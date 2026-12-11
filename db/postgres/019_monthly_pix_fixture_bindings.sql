BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE monthly_pix_fixture_bindings(
 reference text PRIMARY KEY REFERENCES monthly_pix_reservations(reference),
 snapshot_hash text NOT NULL,
 external_reference text NOT NULL UNIQUE,
 amount_cents bigint NOT NULL CHECK(amount_cents=9990),
 order_id text NOT NULL UNIQUE CHECK(order_id ~ '^hml-mp-order-[a-z0-9][a-z0-9_-]{1,47}$'),
 payment_id text NOT NULL UNIQUE CHECK(payment_id ~ '^hml-mp-payment-[a-z0-9][a-z0-9_-]{1,47}$'));
CREATE FUNCTION monthly_fixture_binding_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM monthly_pix_reservations m JOIN c6_subscriptions s USING(reference) WHERE m.reference=NEW.reference AND m.provider='mercadopago' AND m.snapshot_hash=NEW.snapshot_hash AND m.external_reference=NEW.external_reference AND s.amount_cents=NEW.amount_cents) THEN RAISE EXCEPTION 'monthly fixture binding conflict'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER monthly_fixture_bind BEFORE INSERT ON monthly_pix_fixture_bindings FOR EACH ROW EXECUTE FUNCTION monthly_fixture_binding_guard();
CREATE TRIGGER monthly_fixture_immutable BEFORE UPDATE OR DELETE ON monthly_pix_fixture_bindings FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON monthly_pix_fixture_bindings TO apois_pay_runtime;
COMMIT;
