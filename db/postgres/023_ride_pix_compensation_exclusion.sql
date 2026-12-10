BEGIN;
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
-- Conservative HML gate, NOT a policy for real cancellation compensation.
-- Serialize both insertion paths by the same per-ride advisory transaction lock.
-- A positive legacy compensation and a direct fare record may not coexist.
CREATE FUNCTION ride_pix_compensation_exclusion() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('apois-pay-ride-comp:' || NEW.ride_id, 0));
  IF TG_TABLE_NAME='ride_direct_pix' THEN
    IF EXISTS (SELECT 1 FROM apois_pay_hml.direct_compensations
      WHERE ride_id=NEW.ride_id AND amount_cents>0) THEN
      RAISE EXCEPTION 'HML: positive compensation exists; direct fare requires joint review';
    END IF;
  ELSIF TG_TABLE_NAME='direct_compensations' THEN
    IF NEW.amount_cents>0 AND EXISTS (SELECT 1 FROM apois_pay_hml.ride_direct_pix
      WHERE ride_id=NEW.ride_id) THEN
      RAISE EXCEPTION 'HML: direct fare exists; positive compensation requires joint review';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unexpected HML payment table';
  END IF;
  RETURN NEW;
END $$;
-- Reject inconsistent pre-existing snapshots rather than silently rewriting debt.
LOCK TABLE ride_direct_pix, direct_compensations IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_direct_pix r JOIN direct_compensations c USING (ride_id)
    WHERE c.amount_cents>0) THEN
    RAISE EXCEPTION 'HML existing overlap requires review';
  END IF;
END $$;
CREATE TRIGGER ride_pix_compensation_exclusion BEFORE INSERT ON ride_direct_pix
  FOR EACH ROW EXECUTE FUNCTION ride_pix_compensation_exclusion();
CREATE TRIGGER compensation_ride_pix_exclusion BEFORE INSERT OR UPDATE OF ride_id,amount_cents ON direct_compensations
  FOR EACH ROW EXECUTE FUNCTION ride_pix_compensation_exclusion();
COMMIT;
