\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = apois_pay_hml, pg_catalog;
INSERT INTO recipients VALUES ('fake-driver','driver',true);
INSERT INTO operations(id,kind,reference,idem,fingerprint,gross_cents,fee_cents)
VALUES ('00000000-0000-4000-8000-000000000001','ride','fake-order','fake-key',repeat('a',64),1500,15);
INSERT INTO allocations VALUES ('00000000-0000-4000-8000-000000000001','fake-driver',1500,15);
INSERT INTO outbox(operation_id) VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO audit(action,target) VALUES ('test','fake-order');
DO $$ BEGIN
  BEGIN
    UPDATE operations SET state='settled';
    RAISE EXCEPTION 'Transição indevida aceita' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    INSERT INTO operations(id,kind,reference,idem,fingerprint,gross_cents,fee_cents)
    VALUES ('00000000-0000-4000-8000-000000000002','ride','fake-other','fake-key',repeat('a',64),1500,15);
    RAISE EXCEPTION 'Duplicidade aceita' USING ERRCODE='XX000';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    DELETE FROM audit;
    RAISE EXCEPTION 'Exclusão de auditoria aceita' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
UPDATE operations SET state='pending',provider_reference='sim-fake';
UPDATE operations SET state='settled';
UPDATE outbox SET completed_at=now(),attempts=1;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN
  BEGIN
    UPDATE allocations SET gross_cents=1499;
    RAISE EXCEPTION 'Conservação indevida aceita' USING ERRCODE='XX000';
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
ROLLBACK;
