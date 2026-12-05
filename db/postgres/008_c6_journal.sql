BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE c6_mock_attempts(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 attempt_id text NOT NULL UNIQUE CHECK(attempt_id ~ '^hml-[A-Za-z0-9_-]{1,100}$'),
 code text NOT NULL CHECK(code ~ '^[A-Z]+_[0-9]+(_[0-9]+)?$'),
 status text NOT NULL CHECK(status IN ('passed','failed','blocked')),
 http_status integer CHECK(http_status BETWEEN 100 AND 599),
 actor text NOT NULL CHECK(actor ~ '^[A-Za-z0-9_.:-]{1,128}$'),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(status<>'blocked' OR http_status IS NULL));
CREATE TABLE c6_subscriptions(
 reference text PRIMARY KEY CHECK(reference ~ '^hml-[A-Za-z0-9_-]{1,100}$'),
 partner_id text NOT NULL CHECK(partner_id ~ '^hml-[A-Za-z0-9_-]{1,100}$'),period text NOT NULL CHECK(period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),
 due_date text NOT NULL CHECK(due_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND left(due_date,7)=period),
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(partner_id,period));
CREATE TABLE c6_subscription_events(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,event_id text UNIQUE NOT NULL CHECK(event_id ~ '^hml-[A-Za-z0-9_-]{1,100}$'),
 reference text NOT NULL REFERENCES c6_subscriptions(reference),event_type text NOT NULL CHECK(event_type IN ('consent','receipt')),
 consent text,e2e_id text UNIQUE CHECK(e2e_id ~ '^hml-[A-Za-z0-9_-]{1,100}$'),amount_cents bigint,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((event_type='consent' AND consent IS NOT NULL AND consent IN ('granted','revoked') AND e2e_id IS NULL AND amount_cents IS NULL) OR (event_type='receipt' AND consent IS NULL AND e2e_id IS NOT NULL AND amount_cents IS NOT NULL AND amount_cents BETWEEN 1 AND 100000000)));
CREATE INDEX c6_subscription_events_ref ON c6_subscription_events(reference,seq);
CREATE FUNCTION c6_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'C6 append only'; END $$;
CREATE TRIGGER c6_attempt_immutable BEFORE UPDATE OR DELETE ON c6_mock_attempts FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER c6_subscription_immutable BEFORE UPDATE OR DELETE ON c6_subscriptions FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER c6_event_immutable BEFORE UPDATE OR DELETE ON c6_subscription_events FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON c6_mock_attempts,c6_subscriptions,c6_subscription_events TO apois_pay_runtime;
GRANT USAGE,SELECT ON SEQUENCE c6_mock_attempts_seq_seq,c6_subscription_events_seq_seq TO apois_pay_runtime;
COMMIT;
