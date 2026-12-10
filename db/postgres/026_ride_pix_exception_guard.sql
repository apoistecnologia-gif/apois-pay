BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE FUNCTION ride_pix_exception_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE ev jsonb; prior_refund jsonb; new_refund jsonb; kind text;
BEGIN
 IF TG_OP='INSERT' THEN
  IF (NEW.data->'paymentReportedAt'='null'::jsonb AND NEW.data->'driverDeclaredAt'='null'::jsonb
   AND NEW.data->'driverDeclaredAmountCents'='null'::jsonb AND NEW.data->'paymentClaimLate'='false'::jsonb
   AND NEW.data->'refund'='null'::jsonb) IS NOT TRUE
  THEN RAISE EXCEPTION 'HML initial declarations must be empty'; END IF;
  RETURN NEW;
 END IF;
 IF (OLD.data->'paymentReportedAt'<>'null'::jsonb AND OLD.data->'paymentReportedAt' IS DISTINCT FROM NEW.data->'paymentReportedAt')
 OR (OLD.data->'driverDeclaredAt'<>'null'::jsonb AND
    (OLD.data->'driverDeclaredAt' IS DISTINCT FROM NEW.data->'driverDeclaredAt'
     OR OLD.data->'driverDeclaredAmountCents' IS DISTINCT FROM NEW.data->'driverDeclaredAmountCents'))
 OR (OLD.data->'paymentClaimLate'='true'::jsonb AND NEW.data->'paymentClaimLate' IS DISTINCT FROM 'true'::jsonb)
 THEN RAISE EXCEPTION 'HML first declaration history immutable'; END IF;
 SELECT e.data INTO ev FROM apois_pay_hml.ride_direct_pix_events e
 WHERE e.event_id=NEW.data->>'lastEventId' AND e.ride_id=NEW.ride_id
 AND e.created_at=NEW.updated_at AND e.data->>'version'=NEW.version::text;
 kind:=ev->>'type';
 IF (OLD.data->'paymentReportedAt' IS DISTINCT FROM NEW.data->'paymentReportedAt'
 OR OLD.data->'paymentClaimLate' IS DISTINCT FROM NEW.data->'paymentClaimLate') THEN
  IF (kind='PAYMENT_REPORTED' AND ev->>'actorRole'='passenger' AND ev->>'actorId'=NEW.passenger_id
   AND ev->'result'->'paymentReportedAt'=NEW.data->'paymentReportedAt'
   AND ev->'result'->'paymentClaimLate'=NEW.data->'paymentClaimLate'
   AND (OLD.data->'paymentReportedAt'<>'null'::jsonb OR NEW.data->>'paymentReportedAt'=NEW.updated_at::text)
   AND ((NEW.data->'paymentClaimLate'='true'::jsonb AND NEW.ride_status='CANCELLED'
     AND NEW.payment_status='REVIEW_REQUIRED' AND ev->'details'->'lateClaim'='true'::jsonb)
    OR (NEW.data->'paymentClaimLate'='false'::jsonb AND NEW.ride_status='DRIVER_ACCEPTED'
     AND OLD.payment_status='PIX_PRESENTED' AND NEW.payment_status='PAYMENT_REPORTED'
     AND ev->'details'->'lateClaim'='false'::jsonb))) IS NOT TRUE
  THEN RAISE EXCEPTION 'HML payment report event mismatch'; END IF;
 END IF;
 IF (OLD.data->'driverDeclaredAt' IS DISTINCT FROM NEW.data->'driverDeclaredAt'
 OR OLD.data->'driverDeclaredAmountCents' IS DISTINCT FROM NEW.data->'driverDeclaredAmountCents') THEN
  IF (kind='DRIVER_DECLARED_RECEIVED' AND ev->>'actorRole'='driver' AND ev->>'actorId'=NEW.driver_id
   AND ev->'result'->'driverDeclaredAt'=NEW.data->'driverDeclaredAt'
   AND ev->'result'->'driverDeclaredAmountCents'=NEW.data->'driverDeclaredAmountCents'
   AND NEW.data->>'driverDeclaredAt'=NEW.updated_at::text
   AND jsonb_typeof(NEW.data->'driverDeclaredAmountCents')='number'
   AND (NEW.data->>'driverDeclaredAmountCents')::int BETWEEN 1 AND 1000000
   AND ev->'details'->'bankVerified'='false'::jsonb
   AND ((OLD.ride_status='DRIVER_ACCEPTED' AND OLD.payment_status='PAYMENT_REPORTED')
    OR (OLD.ride_status='CANCELLED' AND OLD.payment_status='REVIEW_REQUIRED' AND OLD.data->'paymentClaimLate'='true'::jsonb
     AND ev->'details'->'lateReceiptClaim'='true'::jsonb))) IS NOT TRUE
  THEN RAISE EXCEPTION 'HML receipt declaration event mismatch'; END IF;
 END IF;
 prior_refund:=NULLIF(OLD.data->'refund','null'::jsonb);
 new_refund:=NULLIF(NEW.data->'refund','null'::jsonb);
 IF prior_refund IS DISTINCT FROM new_refund THEN
  IF new_refund IS NULL THEN RAISE EXCEPTION 'HML full refund cannot be removed'; END IF;
  IF (ev->'result'->'refund'=new_refund AND ev->'details'->'bankVerified'='false'::jsonb
    AND ev->'details'->'transferExecuted'='false'::jsonb AND new_refund->'bankVerified'='false'::jsonb
    AND NEW.ride_status='CANCELLED' AND OLD.ride_status='CANCELLED'
    AND new_refund->>'amountCents'=NEW.fare_cents::text AND jsonb_typeof(new_refund->'amountCents')='number') IS NOT TRUE
  THEN RAISE EXCEPTION 'HML full refund event mismatch'; END IF;
  IF prior_refund IS NULL THEN
   IF (kind='REFUND_DECLARED' AND ev->>'actorRole'='driver' AND ev->>'actorId'=NEW.driver_id
    AND OLD.payment_status='REVIEW_REQUIRED' AND NEW.payment_status='REFUND_DECLARED'
    AND OLD.data->>'driverDeclaredAmountCents'=OLD.fare_cents::text
    AND OLD.data->'paymentClaimLate'='false'::jsonb AND OLD.data->'disputeReason'='null'::jsonb
    AND NULLIF(OLD.data->'partialRefundClaim','null'::jsonb) IS NULL
    AND new_refund->>'declaredAt'=NEW.updated_at::text AND new_refund->'acknowledgedAt'='null'::jsonb) IS NOT TRUE
   THEN RAISE EXCEPTION 'HML full refund declaration invariant'; END IF;
  ELSE
   IF (kind='REFUND_ACKNOWLEDGED' AND ev->>'actorRole'='passenger' AND ev->>'actorId'=NEW.passenger_id
    AND OLD.payment_status='REFUND_DECLARED' AND NEW.payment_status='REFUND_ACKNOWLEDGED'
    AND (new_refund-'acknowledgedAt')=(prior_refund-'acknowledgedAt')
    AND prior_refund->'acknowledgedAt'='null'::jsonb
    AND new_refund->>'acknowledgedAt'=NEW.updated_at::text) IS NOT TRUE
   THEN RAISE EXCEPTION 'HML full refund acknowledgment invariant'; END IF;
  END IF;
 END IF;
 IF NEW.payment_status IN ('REFUND_DECLARED','REFUND_ACKNOWLEDGED') AND new_refund IS NULL
 THEN RAISE EXCEPTION 'HML refund state without declaration'; END IF;
 IF OLD.ride_status='CANCELLED' AND (NEW.data->'paymentClaimLate'='true'::jsonb OR NEW.data->>'disputeReason' IS NOT NULL)
 AND NEW.payment_status<>'NOT_CREATED' AND NEW.payment_status<>'REVIEW_REQUIRED'
 THEN RAISE EXCEPTION 'HML cancelled exception requires review'; END IF;
 RETURN NEW;
END $$;
LOCK TABLE ride_direct_pix IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM ride_direct_pix WHERE version>0)
 THEN RAISE EXCEPTION 'Existing HML payment histories require migration review'; END IF;
END $$;
CREATE TRIGGER ride_pix_exception_guard BEFORE INSERT OR UPDATE ON ride_direct_pix
 FOR EACH ROW EXECUTE FUNCTION ride_pix_exception_guard();
COMMIT;
