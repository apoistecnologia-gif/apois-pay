BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE monthly_pix_reservations(
 reference text PRIMARY KEY REFERENCES c6_subscriptions(reference),
 obligation_key text NOT NULL UNIQUE CHECK(obligation_key ~ '^[a-f0-9]{64}$'),
 snapshot_hash text NOT NULL UNIQUE CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 provider text NOT NULL CHECK(provider IN ('mercadopago','c6bank')),
 external_reference text NOT NULL UNIQUE,
 CHECK(reference='hml-monthly-'||left(obligation_key,32)),
 CHECK(external_reference=(CASE provider WHEN 'mercadopago' THEN 'hml-mp-' ELSE 'hml-c6-' END)||left(obligation_key,32)));
CREATE FUNCTION monthly_pix_binding() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM c6_subscriptions s WHERE s.reference=NEW.reference AND s.amount_cents=9990 AND left(s.due_date,7)=s.period) OR EXISTS(SELECT 1 FROM c6_subscription_events WHERE reference=NEW.reference) OR EXISTS(SELECT 1 FROM c6_subscription_renewals WHERE reference=NEW.reference OR previous_reference=NEW.reference) THEN RAISE EXCEPTION 'monthly reservation binding'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION monthly_pix_guard_c6_event() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM monthly_pix_reservations WHERE reference=NEW.reference) THEN RAISE EXCEPTION 'monthly reservation not C6 journal'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION monthly_pix_guard_c6_renewal() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM monthly_pix_reservations WHERE reference IN(NEW.reference,NEW.previous_reference)) THEN RAISE EXCEPTION 'monthly reservation not C6 renewal'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER monthly_pix_bind BEFORE INSERT ON monthly_pix_reservations FOR EACH ROW EXECUTE FUNCTION monthly_pix_binding();
CREATE TRIGGER monthly_pix_immutable BEFORE UPDATE OR DELETE ON monthly_pix_reservations FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER monthly_pix_event_guard BEFORE INSERT ON c6_subscription_events FOR EACH ROW EXECUTE FUNCTION monthly_pix_guard_c6_event();
CREATE TRIGGER monthly_pix_renewal_guard BEFORE INSERT ON c6_subscription_renewals FOR EACH ROW EXECUTE FUNCTION monthly_pix_guard_c6_renewal();
GRANT SELECT,INSERT ON monthly_pix_reservations TO apois_pay_runtime;
COMMIT;
