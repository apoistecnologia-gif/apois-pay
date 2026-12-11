BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE direct_compensation_event_audit(
 event_id text PRIMARY KEY REFERENCES direct_compensation_events(event_id),
 data jsonb NOT NULL CHECK((data->>'type' IN ('REPORT_PAYMENT','ACK_PAYMENT','DISPUTE','ESCALATE','REVIEW_UPHOLD','REVIEW_WAIVE','REVIEW_SETTLED') AND data->>'actorId' ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND data->>'actorRole' IN ('passenger','driver','reviewer','system') AND (data->>'caseVersion')::bigint>0 AND (data->>'at')::bigint>=0 AND data->>'previousStatus' IN ('PENDING','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED','DISPUTED','REVIEW_REQUIRED','WAIVED','REVIEW_DECLARED_SETTLED')) IS TRUE)
);
CREATE TABLE direct_compensation_notification_receipts(
 event_id text NOT NULL REFERENCES direct_compensation_event_audit(event_id),
 recipient_role text NOT NULL CHECK(recipient_role IN ('passenger','driver')),
 read_at bigint NOT NULL CHECK(read_at>=0),
 PRIMARY KEY(event_id,recipient_role)
);
CREATE INDEX direct_comp_events_ride ON direct_compensation_events(ride_id,event_id);
CREATE FUNCTION direct_comp_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.data->'evidenceRef' IS DISTINCT FROM OLD.data->'evidenceRef' THEN RAISE EXCEPTION 'Immutable evidence reference'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_evidence_guard BEFORE UPDATE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_evidence_immutable();
CREATE TRIGGER direct_comp_audit_guard BEFORE UPDATE OR DELETE ON direct_compensation_event_audit FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER direct_comp_receipt_guard BEFORE UPDATE OR DELETE ON direct_compensation_notification_receipts FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON direct_compensation_event_audit,direct_compensation_notification_receipts TO apois_pay_runtime;
COMMIT;
