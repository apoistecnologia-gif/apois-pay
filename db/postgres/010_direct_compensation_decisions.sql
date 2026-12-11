BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE direct_compensation_decisions(
 decision_id text PRIMARY KEY CHECK(decision_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 ride_id text NOT NULL REFERENCES direct_compensations(ride_id),
 data jsonb NOT NULL CHECK((data->>'decisionId'=decision_id AND data->>'rideId'=ride_id AND data->>'actorId'='hml-reviewer' AND data->>'type' IN ('REVIEW_UPHOLD','REVIEW_WAIVE','REVIEW_SETTLED') AND (data->>'caseVersion')::bigint>=0 AND jsonb_typeof(data->'paymentUncertain')='boolean' AND jsonb_typeof(data->'evidenceIds')='array' AND jsonb_array_length(data->'evidenceIds') BETWEEN 1 AND 8 AND data->>'reasonCode' IN ('EVIDENCE_CONFIRMED','EVIDENCE_INSUFFICIENT','PAYMENT_DECLARED','EXEMPTION','BILATERAL_REVIEW') AND (data->>'createdAt')::bigint>=0) IS TRUE)
);
CREATE TABLE direct_compensation_consumptions(
 decision_id text PRIMARY KEY REFERENCES direct_compensation_decisions(decision_id),
 event_id text NOT NULL UNIQUE REFERENCES direct_compensation_events(event_id)
);
CREATE TRIGGER direct_comp_decision_guard BEFORE UPDATE OR DELETE ON direct_compensation_decisions FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER direct_comp_consumption_guard BEFORE UPDATE OR DELETE ON direct_compensation_consumptions FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON direct_compensation_decisions,direct_compensation_consumptions TO apois_pay_runtime;
COMMIT;
