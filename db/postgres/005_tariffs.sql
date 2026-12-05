BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE TABLE tariff_profiles(
 id text NOT NULL CHECK(id ~ '^hml-[A-Za-z0-9_.:-]{1,124}$'),
 version integer NOT NULL CHECK(version BETWEEN 1 AND 1000000),
 profile jsonb NOT NULL CHECK(jsonb_typeof(profile)='object' AND profile->>'id' IS NOT NULL AND profile->>'id'=id AND (profile->>'version')::integer IS NOT NULL AND (profile->>'version')::integer=version),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(id,version)
);
CREATE TRIGGER tariff_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON tariff_profiles FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_mutation();
GRANT SELECT,INSERT ON tariff_profiles TO apois_pay_runtime;
-- Enforce allocation caps at the database boundary, in addition to application checks.
CREATE FUNCTION guard_adjustment_allocations() RETURNS trigger LANGUAGE plpgsql SET search_path=apois_pay_hml,pg_catalog AS $$
DECLARE entry jsonb; rid text; amt numeric; gross numeric; used numeric; total numeric:=0; seen text[]:=ARRAY[]::text[];
BEGIN
  PERFORM 1 FROM operations WHERE id=NEW.operation_id FOR UPDATE;
  IF NOT (NEW.result ? 'allocations') THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.result->'allocations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Alocação inválida'; END IF;
  IF jsonb_array_length(NEW.result->'allocations') NOT BETWEEN 1 AND 2 THEN RAISE EXCEPTION 'Alocação inválida'; END IF;
  IF EXISTS(SELECT 1 FROM simulated_adjustments WHERE operation_id=NEW.operation_id AND NOT (result ? 'allocations')) THEN RAISE EXCEPTION 'Ajuste anterior sem distribuição'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(NEW.result->'allocations') LOOP
    rid:=entry->>'recipientId'; amt:=(entry->>'amountCents')::numeric;
    IF rid IS NULL OR amt IS NULL OR amt<=0 OR amt<>trunc(amt) OR rid=ANY(seen) THEN RAISE EXCEPTION 'Alocação inválida'; END IF;
    seen:=array_append(seen,rid);
    SELECT gross_cents INTO gross FROM allocations WHERE operation_id=NEW.operation_id AND recipient_id=rid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recebedor inválido'; END IF;
    SELECT COALESCE(sum((a->>'amountCents')::numeric),0) INTO used FROM simulated_adjustments s CROSS JOIN LATERAL jsonb_array_elements(s.result->'allocations') a WHERE s.operation_id=NEW.operation_id AND a->>'recipientId'=rid;
    IF used+amt>gross THEN RAISE EXCEPTION 'Ajuste excede parcela'; END IF;
    total:=total+amt;
  END LOOP;
  IF total<>NEW.amount_cents THEN RAISE EXCEPTION 'Soma do ajuste inválida'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER adjustment_allocations_guard BEFORE INSERT ON simulated_adjustments FOR EACH ROW EXECUTE FUNCTION guard_adjustment_allocations();
COMMIT;
