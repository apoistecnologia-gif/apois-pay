BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
ALTER TABLE direct_compensation_event_audit DROP CONSTRAINT direct_compensation_event_audit_data_check;
ALTER TABLE direct_compensation_event_audit ADD CONSTRAINT direct_comp_audit_protocol_check CHECK((data->>'type' IN ('REPORT_PAYMENT','ACK_PAYMENT','DISPUTE','ESCALATE','REVIEW_UPHOLD','REVIEW_WAIVE','REVIEW_SETTLED','REPORT_PAYMENT_EXCEPTION','DRIVER_DISPUTE','REFUND_DECLARED','REFUND_ACKNOWLEDGED') AND data->>'actorId' ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND data->>'actorRole' IN ('passenger','driver','reviewer','system') AND (data->>'caseVersion')::bigint>0 AND (data->>'at')::bigint>=0 AND data->>'previousStatus' IN ('PENDING','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED','DISPUTED','REVIEW_REQUIRED','WAIVED','REVIEW_DECLARED_SETTLED')) IS TRUE);
-- Do not permit a previously recorded uncertainty to disappear through a regular update.
CREATE FUNCTION direct_comp_protocol_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.data->>'paymentEverReported'='true' AND NEW.data->>'paymentEverReported' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Payment report is sticky'; END IF;
 IF OLD.data->>'protocolReview'='true' AND NEW.data->>'protocolReview' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Protocol review is sticky'; END IF;
 IF NEW.data->>'protocolReview'='true' AND NEW.data->>'status'='PENDING' THEN RAISE EXCEPTION 'Protocol cannot reopen collection'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_protocol_guard BEFORE UPDATE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_protocol_guard();
COMMIT;
