BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE settlement_reports(
  report_id text PRIMARY KEY, operation_id uuid NOT NULL REFERENCES operations(id),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL CHECK(result->'comparison'->>'result' IS NOT NULL AND result->'comparison'->>'result' IN ('pending','matched','divergent','manual_review')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settlement_report_operation ON settlement_reports(operation_id,report_id);
CREATE TRIGGER settlement_reports_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON settlement_reports FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
GRANT SELECT,INSERT ON settlement_reports TO apois_pay_runtime;
COMMIT;
