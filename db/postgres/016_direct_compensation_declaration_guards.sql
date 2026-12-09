BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE FUNCTION direct_comp_amount_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb; r jsonb; payments jsonb:=COALESCE(NEW.data->'paymentClaims','[]'); refunds jsonb:=COALESCE(NEW.data->'refundClaims','[]');
BEGIN
 IF jsonb_typeof(payments)<>'array' OR jsonb_typeof(refunds)<>'array' OR jsonb_array_length(payments)>16 OR jsonb_array_length(refunds)>16 THEN RAISE EXCEPTION 'Invalid declaration amounts'; END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(payments) LOOP
 IF (p->>'paymentRef' ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND p->>'category' IN ('ORDINARY','PARTIAL','DUPLICATE','LATE','UNCERTAIN') AND ((p->>'category'='UNCERTAIN' AND p->'amountCents'='null'::jsonb) OR (jsonb_typeof(p->'amountCents')='number' AND p->>'amountCents' ~ '^[0-9]+$' AND (p->>'amountCents')::numeric BETWEEN 1 AND 1000000)) AND (p->>'category'<>'ORDINARY' OR (p->>'amountCents')::numeric=NEW.amount_cents) AND (p->>'category'<>'PARTIAL' OR (p->>'amountCents')::numeric<NEW.amount_cents)) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid declaration amounts'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(payments) x GROUP BY x->>'paymentRef' HAVING count(*)>1) THEN RAISE EXCEPTION 'Invalid declaration amounts'; END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(refunds) LOOP
 IF (r->>'refundRef' ~ '^hml-[A-Za-z0-9_-]{1,80}$' AND jsonb_typeof(r->'amountCents')='number' AND r->>'amountCents' ~ '^[0-9]+$' AND (r->>'amountCents')::numeric BETWEEN 1 AND 1000000 AND EXISTS(SELECT 1 FROM jsonb_array_elements(payments) x WHERE x->>'paymentRef'=r->>'paymentRef' AND (x->>'amountCents')::numeric >= (SELECT sum((n->>'amountCents')::numeric) FROM jsonb_array_elements(refunds) n WHERE n->>'paymentRef'=r->>'paymentRef')) AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(payments) x WHERE x->>'paymentRef'=r->>'refundRef')) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid declaration amounts'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(refunds) x GROUP BY x->>'refundRef' HAVING count(*)>1) THEN RAISE EXCEPTION 'Invalid declaration amounts'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_amount_guard BEFORE INSERT OR UPDATE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_amount_guard();
CREATE INDEX direct_comp_refund_review_page ON direct_compensation_refund_reviews(ride_id,review_id);
COMMIT;
