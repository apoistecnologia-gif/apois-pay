BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE recipient_finance_profiles(
 recipient_id text NOT NULL REFERENCES recipients(id) CHECK(recipient_id LIKE 'hml-%'),
 version integer NOT NULL CHECK(version BETWEEN 1 AND 1000000),
 status text NOT NULL CHECK(status IN ('pending','approved','suspended')),
 reason text NOT NULL CHECK((status='pending' AND reason IN ('initial_review','reassessment')) OR (status='approved' AND reason='fixture_verified') OR (status='suspended' AND reason IN ('risk_review','fixture_invalid','administrative_hold'))),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(recipient_id,version)
);
CREATE FUNCTION guard_finance_profile() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE enabled boolean; prev recipient_finance_profiles%ROWTYPE;
BEGIN
 SELECT active INTO enabled FROM recipients WHERE id=NEW.recipient_id FOR UPDATE;
 SELECT * INTO prev FROM recipient_finance_profiles WHERE recipient_id=NEW.recipient_id ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(prev.version,0)+1 OR (prev.version IS NULL AND NEW.status<>'pending') OR (prev.status='suspended' AND NEW.status='approved') OR (NEW.status='approved' AND NOT enabled) THEN RAISE EXCEPTION 'Perfil inválido'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_profile_guard BEFORE INSERT ON recipient_finance_profiles FOR EACH ROW EXECUTE FUNCTION guard_finance_profile();
CREATE TRIGGER finance_profile_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON recipient_finance_profiles FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
CREATE FUNCTION guard_finance_allocation() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE profile_status text; enabled boolean;
BEGIN
 SELECT active INTO enabled FROM recipients WHERE id=NEW.recipient_id FOR SHARE;
 SELECT status INTO profile_status FROM recipient_finance_profiles WHERE recipient_id=NEW.recipient_id ORDER BY version DESC LIMIT 1;
 IF NOT enabled OR (profile_status IS NOT NULL AND profile_status<>'approved') THEN RAISE EXCEPTION 'Recebedor sem habilitação'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_allocation_guard BEFORE INSERT ON allocations FOR EACH ROW EXECUTE FUNCTION guard_finance_allocation();
CREATE TABLE review_actions(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, review_id text NOT NULL UNIQUE,
 operation_id uuid NOT NULL REFERENCES operations(id),
 action text NOT NULL CHECK(action IN ('acknowledged','escalated')),
 reason text NOT NULL CHECK((action='acknowledged' AND reason IN ('evidence_seen','adjustment_seen','failure_seen')) OR (action='escalated' AND reason IN ('provider_confirmation_required','allocation_review','investigate_failure'))),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_actions_op ON review_actions(operation_id,seq);
CREATE TRIGGER review_action_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON review_actions FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
GRANT SELECT,INSERT ON recipient_finance_profiles,review_actions TO apois_pay_runtime;
GRANT USAGE,SELECT ON SEQUENCE review_actions_seq_seq TO apois_pay_runtime;
COMMIT;
