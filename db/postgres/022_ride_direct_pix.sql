BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;

CREATE TABLE ride_direct_pix (
  ride_id text PRIMARY KEY CHECK(ride_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  request_id text NOT NULL UNIQUE CHECK(request_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  passenger_id text NOT NULL CHECK(passenger_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  fare_cents integer NOT NULL CHECK(fare_cents BETWEEN 1 AND 1000000),
  fare_version text NOT NULL CHECK(fare_version ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  driver_id text CHECK(driver_id IS NULL OR (driver_id ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND driver_id<>passenger_id)),
  pix_key text CHECK(pix_key IS NULL OR pix_key ~ '^[a-z0-9._-]{1,35}@example[.]invalid$'),
  pix_key_version text CHECK(pix_key_version IS NULL OR pix_key_version ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  pix_key_owner_id text CHECK(pix_key_owner_id IS NULL OR pix_key_owner_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  txid text UNIQUE CHECK(txid IS NULL OR txid ~ '^[A-Z0-9]{25}$'),
  br_code text,
  ride_status text NOT NULL CHECK(ride_status IN ('REQUESTED','DRIVER_ACCEPTED','IN_PROGRESS','COMPLETED','CANCELLED')),
  payment_status text NOT NULL CHECK(payment_status IN ('NOT_CREATED','PIX_PRESENTED','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED','DISPUTED','REVIEW_REQUIRED','REFUND_DECLARED','REFUND_ACKNOWLEDGED')),
  version integer NOT NULL CHECK(version>=0),
  created_at bigint NOT NULL CHECK(created_at>=0),
  updated_at bigint NOT NULL CHECK(updated_at>=created_at),
  data jsonb NOT NULL,
  CHECK((data->>'mode'='simulation_only' AND data->>'rideId'=ride_id AND data->>'requestId'=request_id
    AND data->>'passengerId'=passenger_id AND (data->>'fareCents')::integer=fare_cents
    AND data->>'fareVersion'=fare_version AND data->>'driverId' IS NOT DISTINCT FROM driver_id
    AND data->>'txid' IS NOT DISTINCT FROM txid AND data->>'brCode' IS NOT DISTINCT FROM br_code
    AND data->>'rideStatus'=ride_status AND data->>'paymentStatus'=payment_status
    AND (data->>'version')::integer=version AND (data->>'createdAt')::bigint=created_at
    AND (data->>'updatedAt')::bigint=updated_at AND data->>'bankVerified'='false'
    AND data->>'custody'='false' AND data->>'commissionCents'='0') IS TRUE),
  CHECK(
    (driver_id IS NULL AND pix_key IS NULL AND pix_key_version IS NULL AND pix_key_owner_id IS NULL
      AND data->'keySnapshot'='null'::jsonb)
    OR
    (driver_id IS NOT NULL AND pix_key IS NOT NULL AND pix_key_version IS NOT NULL
      AND pix_key_owner_id=driver_id AND data->'keySnapshot'->>'key'=pix_key
      AND data->'keySnapshot'->>'version'=pix_key_version
      AND data->'keySnapshot'->>'ownerId'=driver_id
      AND data->'keySnapshot'->>'verified'='true')
  ),
  CHECK(
    (txid IS NULL AND br_code IS NULL AND payment_status='NOT_CREATED')
    OR (txid IS NOT NULL AND br_code IS NOT NULL AND payment_status<>'NOT_CREATED')
  )
);
CREATE INDEX ride_direct_pix_review_idx ON ride_direct_pix(payment_status,updated_at);
CREATE TABLE ride_direct_pix_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id text NOT NULL UNIQUE CHECK(event_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
  ride_id text NOT NULL REFERENCES ride_direct_pix(ride_id),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  data jsonb NOT NULL,
  created_at bigint NOT NULL CHECK(created_at>=0),
  CHECK((data->>'eventId'=event_id AND data->>'rideId'=ride_id
    AND data->>'actorId' ~ '^hml-[A-Za-z0-9_-]{1,80}$'
    AND data->'result' IS NOT NULL AND NOT (data ? 'keySnapshot') AND NOT (data ? 'pixKey')) IS TRUE)
);
CREATE INDEX ride_direct_pix_events_ride_idx ON ride_direct_pix_events(ride_id,seq);

CREATE FUNCTION ride_direct_pix_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Ride Pix append only'; END IF;
  IF (NEW.ride_id,NEW.request_id,NEW.passenger_id,NEW.fare_cents,NEW.fare_version,NEW.created_at)
    IS DISTINCT FROM (OLD.ride_id,OLD.request_id,OLD.passenger_id,OLD.fare_cents,OLD.fare_version,OLD.created_at)
    THEN RAISE EXCEPTION 'Ride Pix immutable fare/request'; END IF;
  IF (OLD.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id)
    OR (OLD.pix_key IS NOT NULL AND NEW.pix_key IS DISTINCT FROM OLD.pix_key)
    OR (OLD.pix_key_version IS NOT NULL AND NEW.pix_key_version IS DISTINCT FROM OLD.pix_key_version)
    OR (OLD.pix_key_owner_id IS NOT NULL AND NEW.pix_key_owner_id IS DISTINCT FROM OLD.pix_key_owner_id)
    OR (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid)
    OR (OLD.br_code IS NOT NULL AND NEW.br_code IS DISTINCT FROM OLD.br_code)
    OR (OLD.data->'keySnapshot' IS DISTINCT FROM NEW.data->'keySnapshot' AND OLD.data->'keySnapshot'<>'null'::jsonb)
    THEN RAISE EXCEPTION 'Ride Pix immutable beneficiary/payment snapshot'; END IF;
  IF NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at
    THEN RAISE EXCEPTION 'Ride Pix version/time regression'; END IF;
  IF NOT EXISTS(
    SELECT 1 FROM apois_pay_hml.ride_direct_pix_events e
    WHERE e.event_id=NEW.data->>'lastEventId' AND e.ride_id=NEW.ride_id
      AND e.data->'result'->>'version'=NEW.version::text
  ) THEN RAISE EXCEPTION 'Ride Pix event/update binding mismatch'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ride_direct_pix_guard BEFORE UPDATE OR DELETE ON ride_direct_pix
FOR EACH ROW EXECUTE FUNCTION ride_direct_pix_guard();

CREATE FUNCTION ride_direct_pix_events_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Ride Pix events append only'; END $$;
CREATE TRIGGER ride_direct_pix_events_guard BEFORE UPDATE OR DELETE ON ride_direct_pix_events
FOR EACH ROW EXECUTE FUNCTION ride_direct_pix_events_guard();

REVOKE ALL ON ride_direct_pix,ride_direct_pix_events FROM PUBLIC;
GRANT SELECT,INSERT ON ride_direct_pix TO apois_pay_runtime;
GRANT UPDATE(driver_id,pix_key,pix_key_version,pix_key_owner_id,txid,br_code,ride_status,payment_status,version,updated_at,data)
  ON ride_direct_pix TO apois_pay_runtime;
GRANT SELECT,INSERT ON ride_direct_pix_events TO apois_pay_runtime;
GRANT USAGE,SELECT ON SEQUENCE ride_direct_pix_events_seq_seq TO apois_pay_runtime;
COMMIT;
