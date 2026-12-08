BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM direct_compensation_consumptions c JOIN direct_compensation_decisions d USING(decision_id)
 JOIN direct_compensation_events e USING(event_id)
 WHERE (d.ride_id=e.ride_id AND e.result->>'decisionId'=d.decision_id AND (e.result->>'caseVersion')::bigint=(d.data->>'caseVersion')::bigint+1) IS NOT TRUE)
 THEN RAISE EXCEPTION 'Existing decision/event mismatch'; END IF;
END $$;
CREATE FUNCTION direct_comp_decision_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM direct_compensation_decisions d JOIN direct_compensation_events e ON e.event_id=NEW.event_id
 WHERE d.decision_id=NEW.decision_id AND d.ride_id=e.ride_id AND e.result->>'decisionId'=d.decision_id
 AND (e.result->>'caseVersion')::bigint=(d.data->>'caseVersion')::bigint+1)
 THEN RAISE EXCEPTION 'Decision/event mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_consumption_binding BEFORE INSERT ON direct_compensation_consumptions FOR EACH ROW EXECUTE FUNCTION direct_comp_decision_binding();
COMMIT;
