BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
ALTER TABLE audit ADD COLUMN actor text NOT NULL DEFAULT 'legacy-unattributed' CHECK(actor ~ '^[A-Za-z0-9_.:-]{1,128}$');
CREATE TABLE operator_totp_steps(
 operator_id text PRIMARY KEY CHECK(operator_id ~ '^hml-op-[A-Za-z0-9_-]{1,64}$'),
 last_step bigint NOT NULL CHECK(last_step>=0)
);
CREATE FUNCTION guard_operator_step() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.operator_id<>OLD.operator_id OR NEW.last_step<=OLD.last_step THEN RAISE EXCEPTION 'Passo TOTP não pode retroceder'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER operator_step_guard BEFORE UPDATE ON operator_totp_steps FOR EACH ROW EXECUTE FUNCTION guard_operator_step();
GRANT SELECT,INSERT ON operator_totp_steps TO apois_pay_runtime;
GRANT UPDATE(last_step) ON operator_totp_steps TO apois_pay_runtime;
COMMIT;
