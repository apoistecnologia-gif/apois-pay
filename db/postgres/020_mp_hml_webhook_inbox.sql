BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE mp_hml_webhook_resources(
 resource_key text PRIMARY KEY CHECK(resource_key ~ '^[a-f0-9]{64}$'),
 order_id text NOT NULL CHECK(order_id ~* '^ORD[A-Za-z0-9]{1,77}$'),
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mp_hml_webhook_deliveries(
 delivery_key text PRIMARY KEY CHECK(delivery_key ~ '^[a-f0-9]{64}$'),
 resource_key text NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX mp_hml_webhook_deliveries_resource ON mp_hml_webhook_deliveries(resource_key);
CREATE TRIGGER mp_hml_resource_immutable BEFORE UPDATE OR DELETE ON mp_hml_webhook_resources FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER mp_hml_delivery_immutable BEFORE UPDATE OR DELETE ON mp_hml_webhook_deliveries FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON mp_hml_webhook_resources,mp_hml_webhook_deliveries TO apois_pay_runtime;
COMMIT;
