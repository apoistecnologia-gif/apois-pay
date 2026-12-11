BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
CREATE FUNCTION ride_pix_partial_refund_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE p jsonb; prev jsonb; proposal jsonb; ev jsonb;
BEGIN
 p:=NULLIF(NEW.data->'partialRefundClaim','null'::jsonb);
 IF TG_OP='INSERT' THEN
   IF p IS NOT NULL THEN RAISE EXCEPTION 'HML partial refund requires event'; END IF;
   RETURN NEW;
 END IF;
 prev:=NULLIF(OLD.data->'partialRefundClaim','null'::jsonb);
 IF p IS NOT NULL AND NULLIF(NEW.data->'refund','null'::jsonb) IS NOT NULL
 THEN RAISE EXCEPTION 'HML full and partial refund declarations conflict'; END IF;
 IF p IS NOT DISTINCT FROM prev THEN RETURN NEW; END IF;
 IF p IS NULL THEN RAISE EXCEPTION 'HML partial refund cannot be removed'; END IF;
 proposal:=OLD.data->'cancellationProposal';
 SELECT e.data INTO ev FROM apois_pay_hml.ride_direct_pix_events e
 WHERE e.event_id=NEW.data->>'lastEventId' AND e.ride_id=NEW.ride_id
 AND e.created_at=NEW.updated_at AND e.data->>'version'=NEW.version::text;
 IF (ev->'result'->'partialRefundClaim'=p AND ev->'details'->'partialRefundClaim'=p
 AND ev->>'at'=NEW.updated_at::text AND ev->'details'->'requiresReview'='true'::jsonb
 AND p->>'mode'='simulation_only' AND p->>'proposalId'=proposal->>'proposalId'
 AND p->>'txid'=NEW.txid AND p->>'refundRef' ~ '^hml-[A-Za-z0-9_-]{1,80}$'
 AND jsonb_typeof(p->'amountCents')='number' AND (p->>'amountCents')::int BETWEEN 1 AND NEW.fare_cents-1
 AND p->'amountCents'=proposal->'proposedRefundCents'
 AND p->'bankVerified'='false'::jsonb AND p->'authorization'='false'::jsonb
 AND p->'transferExecuted'='false'::jsonb
 AND OLD.ride_status='CANCELLED' AND NEW.ride_status='CANCELLED'
 AND OLD.payment_status='REVIEW_REQUIRED' AND NEW.payment_status='REVIEW_REQUIRED'
 AND OLD.data->>'reviewReason'='STATIC_QR_MAY_REMAIN_PAYABLE'
 AND OLD.data->'refund'='null'::jsonb AND OLD.data->'disputeReason'='null'::jsonb
 AND OLD.data->'paymentClaimLate'='false'::jsonb) IS NOT TRUE
 THEN RAISE EXCEPTION 'HML partial refund invariant'; END IF;
 IF prev IS NULL THEN
  IF (ev->>'type'='PARTIAL_REFUND_DECLARED' AND ev->>'actorRole'='driver' AND ev->>'actorId'=OLD.driver_id
   AND jsonb_typeof(proposal->'driverAcceptedAt')='number' AND jsonb_typeof(proposal->'passengerAcceptedAt')='number'
   AND OLD.version=(proposal->>'recordedVersion')::int+2
   AND p->>'declaredVersion'=NEW.version::text AND p->>'declaredAt'=NEW.updated_at::text
   AND p->'acknowledgedAt'='null'::jsonb) IS NOT TRUE
  THEN RAISE EXCEPTION 'HML partial refund declaration invariant'; END IF;
 ELSE
  IF ((p-'acknowledgedAt')=(prev-'acknowledgedAt')
   AND ev->>'type'='PARTIAL_REFUND_ACKNOWLEDGED' AND ev->>'actorRole'='passenger' AND ev->>'actorId'=OLD.passenger_id
   AND OLD.version=(prev->>'declaredVersion')::int AND prev->'acknowledgedAt'='null'::jsonb
   AND p->>'acknowledgedAt'=NEW.updated_at::text) IS NOT TRUE
  THEN RAISE EXCEPTION 'HML partial refund acknowledgment invariant'; END IF;
 END IF;
 RETURN NEW;
END $$;
LOCK TABLE ride_direct_pix IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM ride_direct_pix WHERE NULLIF(data->'partialRefundClaim','null'::jsonb) IS NOT NULL)
 THEN RAISE EXCEPTION 'Existing HML partial refunds require migration review'; END IF;
END $$;
CREATE TRIGGER ride_pix_partial_refund_guard BEFORE INSERT OR UPDATE ON ride_direct_pix
 FOR EACH ROW EXECUTE FUNCTION ride_pix_partial_refund_guard();
COMMIT;
