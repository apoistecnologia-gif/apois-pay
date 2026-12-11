BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE c6_subscription_renewals(previous_reference text NOT NULL UNIQUE REFERENCES c6_subscriptions(reference),reference text PRIMARY KEY REFERENCES c6_subscriptions(reference),actor text NOT NULL CHECK(actor ~ '^[A-Za-z0-9_.:-]{1,128}$'),created_at timestamptz NOT NULL DEFAULT now(),CHECK(previous_reference<>reference));
CREATE FUNCTION c6_renewal_binding() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM c6_subscriptions p JOIN c6_subscriptions n ON n.reference=NEW.reference WHERE p.reference=NEW.previous_reference AND p.partner_id=n.partner_id AND n.period=to_char(to_date(p.period||'-01','YYYY-MM-DD')+interval '1 month','YYYY-MM')) THEN RAISE EXCEPTION 'C6 renewal mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER c6_renewal_bind BEFORE INSERT ON c6_subscription_renewals FOR EACH ROW EXECUTE FUNCTION c6_renewal_binding();
CREATE TRIGGER c6_renewal_immutable BEFORE UPDATE OR DELETE ON c6_subscription_renewals FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON c6_subscription_renewals TO apois_pay_runtime;
COMMIT;
