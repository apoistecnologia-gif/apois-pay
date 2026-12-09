BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE mp_hml_lookup_claims(
 resource_key text NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 attempt_no bigint NOT NULL CHECK(attempt_no>0),
 token text NOT NULL UNIQUE,
 generation bigint NOT NULL CHECK(generation>0),
 claimed_ms bigint NOT NULL CHECK(claimed_ms>=0),
 expires_ms bigint NOT NULL CHECK(expires_ms=claimed_ms+30000),
 PRIMARY KEY(resource_key,attempt_no));
CREATE TABLE mp_hml_lookup_results(
 token text PRIMARY KEY REFERENCES mp_hml_lookup_claims(token),
 outcome text NOT NULL CHECK(outcome IN('inspection_recorded','manual_review','retry_required')),
 completed_ms bigint NOT NULL CHECK(completed_ms>=0));
CREATE FUNCTION mp_lookup_claim_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-webhook-resource:'||NEW.resource_key,0));
 IF NEW.generation<>(SELECT count(*) FROM mp_hml_webhook_deliveries WHERE resource_key=NEW.resource_key) OR NEW.attempt_no<>(SELECT coalesce(max(attempt_no),0)+1 FROM mp_hml_lookup_claims WHERE resource_key=NEW.resource_key) THEN RAISE EXCEPTION 'lookup claim conflict'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION mp_lookup_result_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE resource text;
BEGIN
 SELECT resource_key INTO resource FROM mp_hml_lookup_claims WHERE token=NEW.token;
 IF resource IS NULL THEN RAISE EXCEPTION 'lookup result conflict'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-webhook-resource:'||resource,0));
 IF NOT EXISTS(SELECT 1 FROM mp_hml_lookup_claims c WHERE c.token=NEW.token AND NEW.completed_ms>=c.claimed_ms AND NEW.completed_ms<c.expires_ms AND c.attempt_no=(SELECT max(attempt_no) FROM mp_hml_lookup_claims WHERE resource_key=resource)) THEN RAISE EXCEPTION 'lookup result conflict'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mp_lookup_claim_bind BEFORE INSERT ON mp_hml_lookup_claims FOR EACH ROW EXECUTE FUNCTION mp_lookup_claim_guard();
CREATE TRIGGER mp_lookup_result_bind BEFORE INSERT ON mp_hml_lookup_results FOR EACH ROW EXECUTE FUNCTION mp_lookup_result_guard();
CREATE TRIGGER mp_lookup_claim_immutable BEFORE UPDATE OR DELETE ON mp_hml_lookup_claims FOR EACH ROW EXECUTE FUNCTION c6_append_only();
CREATE TRIGGER mp_lookup_result_immutable BEFORE UPDATE OR DELETE ON mp_hml_lookup_results FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON mp_hml_lookup_claims,mp_hml_lookup_results TO apois_pay_runtime;
COMMIT;
