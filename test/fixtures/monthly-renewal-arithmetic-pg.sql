-- Test fixture ONLY. Never a runtime migration or financial journal.
BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' OR current_user<>'apois_hml' THEN RAISE EXCEPTION 'disposable fixture only'; END IF; END $$;
CREATE SCHEMA pay129_arithmetic_lab;
REVOKE ALL ON SCHEMA pay129_arithmetic_lab FROM PUBLIC;
GRANT USAGE ON SCHEMA pay129_arithmetic_lab TO apois_pay_runtime;
CREATE TABLE pay129_arithmetic_lab.examples(
 reference text PRIMARY KEY, partner text NOT NULL, period text NOT NULL,
 snapshot text NOT NULL, order_id text NOT NULL UNIQUE, payment_id text NOT NULL UNIQUE,
 confirmed text NOT NULL, ordinal integer NOT NULL CHECK(ordinal>0),
 previous_end text, previous_anchor integer, proposed_end text NOT NULL,
 proposed_anchor integer NOT NULL CHECK(proposed_anchor BETWEEN 1 AND 31),
 UNIQUE(partner,ordinal), UNIQUE(partner,period),
 CHECK(partner LIKE 'hml-arithmetic-pg-%'),
 CHECK(order_id LIKE 'hml-mp-order-%' AND payment_id LIKE 'hml-mp-payment-%')
);
REVOKE ALL ON pay129_arithmetic_lab.examples FROM PUBLIC;
GRANT SELECT,INSERT ON pay129_arithmetic_lab.examples TO apois_pay_runtime;
-- Failure injection exists exclusively in this test schema.
CREATE FUNCTION pay129_arithmetic_lab.failure_probe() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.partner='hml-arithmetic-pg-rollback' AND NEW.ordinal=2 AND NEW.confirmed='2027-02-11T15:00:00.000Z' THEN
  RAISE EXCEPTION 'fictional arithmetic rollback';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER failure_probe AFTER INSERT ON pay129_arithmetic_lab.examples FOR EACH ROW EXECUTE FUNCTION pay129_arithmetic_lab.failure_probe();
COMMIT;
