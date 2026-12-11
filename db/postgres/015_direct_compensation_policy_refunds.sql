BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE FUNCTION direct_comp_policy_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.data->'policySnapshot' IS DISTINCT FROM OLD.data->'policySnapshot' THEN RAISE EXCEPTION 'Immutable policy snapshot'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_policy_guard BEFORE UPDATE ON direct_compensations FOR EACH ROW EXECUTE FUNCTION direct_comp_policy_immutable();
CREATE TABLE direct_compensation_refund_reviews(
 review_id text PRIMARY KEY CHECK(review_id ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 ride_id text NOT NULL REFERENCES direct_compensations(ride_id),
 refund_ref text NOT NULL CHECK(refund_ref ~ '^hml-[A-Za-z0-9_-]{1,80}$'),
 case_version bigint NOT NULL CHECK(case_version>=0),
 data jsonb NOT NULL,
 UNIQUE(ride_id,refund_ref,case_version),
 CHECK((data->>'reviewId'=review_id AND data->>'rideId'=ride_id AND data->>'refundRef'=refund_ref AND (data->>'caseVersion')::bigint=case_version AND data->>'actorId'='hml-reviewer' AND data->>'outcome' IN ('DECLARATIONS_REVIEWED','NEEDS_EVIDENCE','CONTESTED') AND data->>'reasonCode' IN ('BILATERAL_REVIEW','EVIDENCE_INSUFFICIENT','AMOUNT_DISPUTED','DECLARATIONS_MATCH') AND data->>'refundFingerprint' ~ '^[a-f0-9]{64}$' AND data->'bankVerified'='false'::jsonb AND data->'transferExecuted'='false'::jsonb) IS TRUE)
);
CREATE FUNCTION direct_comp_refund_review_bind() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM direct_compensations o CROSS JOIN LATERAL jsonb_array_elements(COALESCE(o.data->'refundClaims','[]')) r WHERE o.ride_id=NEW.ride_id AND (o.data->>'caseVersion')::bigint=NEW.case_version AND r->>'refundRef'=NEW.refund_ref AND (NEW.data->>'createdAt')::bigint >= (o.data->>'updatedAt')::bigint AND (NEW.data->>'outcome'<>'DECLARATIONS_REVIEWED' OR r->>'acknowledgedAt' IS NOT NULL)) THEN RAISE EXCEPTION 'Refund review binding mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_refund_review_binding BEFORE INSERT ON direct_compensation_refund_reviews FOR EACH ROW EXECUTE FUNCTION direct_comp_refund_review_bind();
CREATE TRIGGER direct_comp_refund_review_guard BEFORE UPDATE OR DELETE ON direct_compensation_refund_reviews FOR EACH ROW EXECUTE FUNCTION c6_append_only();
GRANT SELECT,INSERT ON direct_compensation_refund_reviews TO apois_pay_runtime;
COMMIT;
