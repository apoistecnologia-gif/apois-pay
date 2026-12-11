BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE simulated_adjustments(
  adjustment_id text PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES operations(id),
  type text NOT NULL CHECK(type IN ('refund','chargeback')),
  amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 9007199254740991),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX adjustment_operation ON simulated_adjustments(operation_id,adjustment_id);
CREATE TRIGGER adjustment_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON simulated_adjustments FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
CREATE TRIGGER evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON evidence FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
CREATE FUNCTION guard_adjustment() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE op operations%ROWTYPE; previous numeric;
BEGIN
  SELECT * INTO op FROM operations WHERE id=NEW.operation_id FOR UPDATE;
  SELECT COALESCE(sum(amount_cents),0) INTO previous FROM simulated_adjustments WHERE operation_id=NEW.operation_id;
  IF op.id IS NULL OR NOT (op.state='settled' OR (op.state='manual_review' AND previous>0))
     OR previous+NEW.amount_cents>op.gross_cents
  THEN RAISE EXCEPTION 'Ajuste inconsistente'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER adjustment_guard BEFORE INSERT ON simulated_adjustments FOR EACH ROW EXECUTE FUNCTION guard_adjustment();
GRANT SELECT,INSERT ON simulated_adjustments TO apois_pay_runtime;
COMMIT;
