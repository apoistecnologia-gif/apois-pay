BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE UNIQUE INDEX direct_comp_event_version ON direct_compensation_events(ride_id,((result->>'caseVersion')::bigint)) WHERE result ? 'caseVersion';
CREATE FUNCTION direct_comp_audit_binding() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE e direct_compensation_events%ROWTYPE; o direct_compensations%ROWTYPE; role_expected text; actor_expected text; target_status text;
BEGIN
 SELECT * INTO e FROM direct_compensation_events WHERE event_id=NEW.event_id;
 SELECT * INTO o FROM direct_compensations WHERE ride_id=e.ride_id;
 role_expected:=CASE NEW.data->>'type' WHEN 'REPORT_PAYMENT' THEN 'passenger' WHEN 'DISPUTE' THEN 'passenger' WHEN 'REPORT_PAYMENT_EXCEPTION' THEN 'passenger' WHEN 'REFUND_ACKNOWLEDGED' THEN 'passenger' WHEN 'ACK_PAYMENT' THEN 'driver' WHEN 'DRIVER_DISPUTE' THEN 'driver' WHEN 'REFUND_DECLARED' THEN 'driver' WHEN 'ESCALATE' THEN 'system' ELSE 'reviewer' END;
 actor_expected:=CASE role_expected WHEN 'passenger' THEN o.passenger_id WHEN 'driver' THEN o.driver_id WHEN 'system' THEN 'hml-system' ELSE 'hml-reviewer' END;
 target_status:=CASE NEW.data->>'type' WHEN 'REPORT_PAYMENT' THEN 'PAYMENT_REPORTED' WHEN 'ACK_PAYMENT' THEN 'DRIVER_DECLARED_RECEIVED' WHEN 'DISPUTE' THEN 'DISPUTED' WHEN 'REVIEW_UPHOLD' THEN 'PENDING' WHEN 'REVIEW_WAIVE' THEN 'WAIVED' WHEN 'REVIEW_SETTLED' THEN 'REVIEW_DECLARED_SETTLED' ELSE 'REVIEW_REQUIRED' END;
 IF (e.ride_id=o.ride_id AND e.result->>'rideId'=o.ride_id AND e.result->>'passengerId'=o.passenger_id AND e.result->>'driverId'=o.driver_id AND e.result->>'status'=target_status AND NEW.data->>'actorRole'=role_expected AND NEW.data->>'actorId'=actor_expected AND NEW.data->>'previousStatus'=o.data->>'status' AND (NEW.data->>'caseVersion')::bigint=COALESCE((o.data->>'caseVersion')::bigint,0)+1 AND NEW.data->'caseVersion'=e.result->'caseVersion' AND NEW.data->'at'=e.result->'updatedAt' AND (NEW.data->>'at')::bigint >= (o.data->>'updatedAt')::bigint) IS NOT TRUE THEN RAISE EXCEPTION 'Audit binding mismatch'; END IF;
 IF role_expected='reviewer' AND NOT EXISTS(SELECT 1 FROM direct_compensation_decisions d WHERE d.decision_id=NEW.data->>'decisionId' AND d.ride_id=e.ride_id AND d.data->>'actorId'=actor_expected AND d.data->>'type'=NEW.data->>'type' AND (d.data->>'caseVersion')::bigint+1=(NEW.data->>'caseVersion')::bigint AND e.result->>'decisionId'=d.decision_id) THEN RAISE EXCEPTION 'Audit decision mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_audit_binding BEFORE INSERT ON direct_compensation_event_audit FOR EACH ROW EXECUTE FUNCTION direct_comp_audit_binding();
CREATE FUNCTION direct_comp_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF ((NEW.data->>'caseVersion')::bigint=COALESCE((OLD.data->>'caseVersion')::bigint,0)+1 AND (NEW.data->>'updatedAt')::bigint >= (OLD.data->>'updatedAt')::bigint AND EXISTS(SELECT 1 FROM direct_compensation_events e JOIN direct_compensation_event_audit a USING(event_id) WHERE e.ride_id=NEW.ride_id AND e.result=NEW.data-'key' AND a.data->'caseVersion'=NEW.data->'caseVersion' AND a.data->>'previousStatus'=OLD.data->>'status')) IS NOT TRUE THEN RAISE EXCEPTION 'Version or audit mismatch'; END IF;
 -- Existing declarations cannot be removed or rewritten. Acknowledgment is the sole allowed change to a refund.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(OLD.data->'paymentClaims','[]')) p WHERE NOT (COALESCE(NEW.data->'paymentClaims','[]') @> jsonb_build_array(p))) OR EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(OLD.data->'driverDisputes','[]')) p WHERE NOT (COALESCE(NEW.data->'driverDisputes','[]') @> jsonb_build_array(p))) OR EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(OLD.data->'refundClaims','[]')) p WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.data->'refundClaims','[]')) n WHERE n-'acknowledgedAt'=p-'acknowledgedAt' AND (p->'acknowledgedAt'=n->'acknowledgedAt' OR (p->>'acknowledgedAt' IS NULL AND (n->>'acknowledgedAt')::bigint >= (p->>'declaredAt')::bigint)))) THEN RAISE EXCEPTION 'Declaration history immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_version_guard BEFORE UPDATE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_version_guard();
COMMIT;
