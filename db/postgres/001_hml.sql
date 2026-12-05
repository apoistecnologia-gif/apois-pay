-- Exclusivamente banco descartável de homologação, sem dados reais.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS apois_pay_hml;
SET LOCAL search_path = apois_pay_hml, pg_catalog;
CREATE TABLE recipients (
  id text PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  role text NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE operations (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('ride','delivery','subscription')),
  reference text NOT NULL UNIQUE, idem text NOT NULL UNIQUE, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE allocations (
  operation_id uuid REFERENCES operations(id), recipient_id text REFERENCES recipients(id),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  PRIMARY KEY(operation_id,recipient_id)
);
CREATE TABLE outbox (
  operation_id uuid PRIMARY KEY REFERENCES operations(id), attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  available_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX outbox_ready ON outbox(available_at) WHERE completed_at IS NULL;
CREATE TABLE evidence (
  provider text NOT NULL CHECK(provider='simulator'), event_id text NOT NULL,
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(provider,event_id)
);
CREATE TABLE audit (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, action text NOT NULL,
  target text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Audit append only'; END $$;
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON audit FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
CREATE FUNCTION guard_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state <> OLD.state AND NOT (
    (OLD.state='queued' AND NEW.state='pending') OR
    (OLD.state='pending' AND NEW.state IN ('settled','failed','manual_review')) OR
    (OLD.state IN ('settled','failed') AND NEW.state='manual_review')
  ) THEN RAISE EXCEPTION 'Transição inválida'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER operation_state BEFORE UPDATE OF state ON operations FOR EACH ROW EXECUTE FUNCTION guard_state();
COMMIT;
