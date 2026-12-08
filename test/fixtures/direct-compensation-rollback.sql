-- CI disposable PostgreSQL ONLY. Deliberately fail the final write of one synthetic transaction.
BEGIN;
DO $$ BEGIN IF current_database()<>'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF; END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE FUNCTION direct_comp_test_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.decision_id='hml-pg-atomic-rollback' THEN RAISE EXCEPTION 'HML_TEST_ROLLBACK'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER direct_comp_test_rollback BEFORE INSERT ON direct_compensation_consumptions
 FOR EACH ROW EXECUTE FUNCTION direct_comp_test_rollback();
COMMIT;
