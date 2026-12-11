BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE direct_compensations(
 ride_id text PRIMARY KEY CHECK(ride_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 passenger_id text NOT NULL CHECK(passenger_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 driver_id text NOT NULL CHECK(driver_id ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND driver_id<>passenger_id),
 txid text UNIQUE NOT NULL CHECK(txid ~ '^[A-Z0-9]{25}$'),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 amount_cents integer NOT NULL CHECK(amount_cents BETWEEN 0 AND 100000),
 data jsonb NOT NULL,
 CHECK((data->>'rideId'=ride_id AND data->>'passengerId'=passenger_id AND data->>'driverId'=driver_id AND data->>'txid'=txid AND (data->>'amountCents')::integer=amount_cents AND data->>'mode'='simulation_only' AND data->>'bankVerified'='false' AND data->>'custody'='false' AND data->>'commissionCents'='0' AND data->>'status' IN ('PENDING','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED','DISPUTED','REVIEW_REQUIRED','WAIVED','REVIEW_DECLARED_SETTLED')) IS TRUE),
 CHECK((amount_cents=0 AND data->>'key' IS NULL) OR (amount_cents>0 AND (data->>'key' ~ '^[a-z0-9._-]{1,35}@example[.]invalid$') IS TRUE))
);
CREATE INDEX direct_comp_passenger ON direct_compensations(passenger_id);
CREATE TABLE direct_compensation_events(
 event_id text PRIMARY KEY CHECK(event_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 ride_id text NOT NULL REFERENCES direct_compensations(ride_id),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 result jsonb NOT NULL CHECK(NOT result ? 'key')
);
CREATE FUNCTION direct_comp_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Compensation append only'; END IF;
 IF (NEW.ride_id,NEW.passenger_id,NEW.driver_id,NEW.txid,NEW.fingerprint,NEW.amount_cents,NEW.data->'key',NEW.data->'keyVersion',NEW.data->'policyVersion',NEW.data->'reason',NEW.data->'createdAt') IS DISTINCT FROM (OLD.ride_id,OLD.passenger_id,OLD.driver_id,OLD.txid,OLD.fingerprint,OLD.amount_cents,OLD.data->'key',OLD.data->'keyVersion',OLD.data->'policyVersion',OLD.data->'reason',OLD.data->'createdAt') THEN RAISE EXCEPTION 'Compensation immutable identity'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_guard BEFORE UPDATE OR DELETE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_immutable();
CREATE TRIGGER direct_comp_event_guard BEFORE UPDATE OR DELETE ON direct_compensation_events FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT,UPDATE(data) ON direct_compensations TO apois_pay_runtime;
GRANT SELECT,INSERT ON direct_compensation_events TO apois_pay_runtime;
COMMIT;
