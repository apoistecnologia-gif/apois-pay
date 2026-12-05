-- Exclusivamente banco descartável de homologação, sem dados reais.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS apois_pay_hml;
SET LOCAL search_path = apois_pay_hml, pg_catalog;
CREATE TABLE recipients (
  id text PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}),
  role text NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operations (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('ride','delivery','subscription')),
  reference text NOT NULL UNIQUE, idem text NOT NULL UNIQUE, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
  role text NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operations (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('ride','delivery','subscription')),
  reference text NOT NULL UNIQUE, idem text NOT NULL UNIQUE, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
  role text NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operations (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('ride','delivery','subscription')),
  reference text NOT NULL UNIQUE, idem text NOT NULL UNIQUE, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
  role text NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operations (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('ride','delivery','subscription')),
  reference text NOT NULL UNIQUE, idem text NOT NULL UNIQUE, fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$$'),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
  gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 1 AND 9007199254740991),
  fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents),
  currency text NOT NULL DEFAULT 'BRL' CHECK(currency='BRL'),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','pending','settled','failed','manual_review')),
  provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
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
  operation_id uuid NOT NULL REFERENCES operations(id), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
),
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
-- Constraint deferred: validate final allocation set at transaction commit.
CREATE FUNCTION validate_allocations(op_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE op operations%ROWTYPE; gross numeric; fee numeric; n integer; drivers integer; merchants integer; couriers integer; platforms integer; fee_payers integer;
BEGIN
  SELECT * INTO op FROM operations WHERE id=op_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(sum(a.gross_cents),0),COALESCE(sum(a.fee_cents),0),count(*),
    count(*) FILTER(WHERE r.role='driver'), count(*) FILTER(WHERE r.role='merchant'),
    count(*) FILTER(WHERE r.role='courier'), count(*) FILTER(WHERE r.role='platform'),count(*) FILTER(WHERE a.fee_cents>0)
  INTO gross,fee,n,drivers,merchants,couriers,platforms,fee_payers
  FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=op_id;
  IF gross<>op.gross_cents OR fee<>op.fee_cents OR fee_payers>1 OR NOT (
    (op.kind='ride' AND n=1 AND drivers=1) OR
    (op.kind='delivery' AND n=2 AND merchants=1 AND couriers=1) OR
    (op.kind='subscription' AND n=1 AND platforms=1)
  ) THEN RAISE EXCEPTION 'Alocação financeira inconsistente'; END IF;
END $$;
CREATE FUNCTION check_operation_allocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM validate_allocations(NEW.id); RETURN NULL; END $$;
CREATE FUNCTION check_allocation_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN PERFORM validate_allocations(OLD.operation_id); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM validate_allocations(NEW.operation_id); END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_operation_split AFTER INSERT OR UPDATE ON operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_operation_allocations();
CREATE CONSTRAINT TRIGGER check_allocation_split AFTER INSERT OR UPDATE OR DELETE ON allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_allocation_change();
CREATE FUNCTION immutable_recipient_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.role<>OLD.role THEN RAISE EXCEPTION 'Papel do recebedor imutável'; END IF; RETURN NEW; END $$;
CREATE TRIGGER recipient_role BEFORE UPDATE OF role ON recipients FOR EACH ROW EXECUTE FUNCTION immutable_recipient_role();
-- Runtime no-login role; login is created separately with a distinct HML password.
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='apois_pay_runtime') THEN CREATE ROLE apois_pay_runtime NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA apois_pay_hml TO apois_pay_runtime;
GRANT SELECT,INSERT ON recipients,operations,allocations,outbox,evidence,audit TO apois_pay_runtime;
GRANT UPDATE(active) ON recipients TO apois_pay_runtime;
GRANT UPDATE(state,provider_reference,updated_at) ON operations TO apois_pay_runtime;
GRANT UPDATE(attempts,completed_at) ON outbox TO apois_pay_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA apois_pay_hml TO apois_pay_runtime;
COMMIT;
