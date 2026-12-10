BEGIN;
DO $$ BEGIN
 IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
SET LOCAL search_path=apois_pay_hml,pg_catalog;
-- Laboratory-only proposal integrity. No financial authorization or transfer.
CREATE FUNCTION ride_pix_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE p jsonb; prev jsonb; ev jsonb; role_name text; actor text; ack_field text; other_field text; ack_count int;
BEGIN
 p := NULLIF(NEW.data->'cancellationProposal','null'::jsonb);
 IF TG_OP='INSERT' THEN
   IF p IS NOT NULL THEN RAISE EXCEPTION 'HML proposal must be recorded by event'; END IF;
   RETURN NEW;
 END IF;
 prev := NULLIF(OLD.data->'cancellationProposal','null'::jsonb);
 IF p IS NOT DISTINCT FROM prev THEN RETURN NEW; END IF;
 IF p IS NULL THEN RAISE EXCEPTION 'HML proposal cannot be removed'; END IF;
 SELECT e.data INTO ev FROM apois_pay_hml.ride_direct_pix_events e
 WHERE e.event_id=NEW.data->>'lastEventId' AND e.ride_id=NEW.ride_id
   AND e.created_at=NEW.updated_at AND e.data->>'version'=NEW.version::text;
 IF (ev->'result'->'cancellationProposal'=p AND ev->>'at'=NEW.updated_at::text
   AND ev->>'rideStatus'=NEW.ride_status AND ev->>'paymentStatus'=NEW.payment_status) IS NOT TRUE
 THEN RAISE EXCEPTION 'HML proposal event mismatch'; END IF;
 IF (p->>'mode'='simulation_only' AND p->>'status'='HML_PROPOSAL_ONLY'
   AND p->>'rideId'=NEW.ride_id AND p->>'txid'=NEW.txid
   AND jsonb_typeof(p->'fareCents')='number' AND (p->>'fareCents')::integer=NEW.fare_cents
   AND jsonb_typeof(p->'declaredReceivedCents')='number' AND (p->>'declaredReceivedCents')::integer=NEW.fare_cents
   AND jsonb_typeof(p->'proposedRefundCents')='number' AND jsonb_typeof(p->'proposedCompensationCents')='number'
   AND (p->>'proposedRefundCents')::integer>=0 AND (p->>'proposedCompensationCents')::integer BETWEEN 0 AND 500
   AND (p->>'proposedRefundCents')::integer+(p->>'proposedCompensationCents')::integer=NEW.fare_cents
   AND p->'authorization'='false'::jsonb AND p->'bankVerified'='false'::jsonb
   AND p->'transferExecuted'='false'::jsonb AND p->'custody'='false'::jsonb
   AND p->'requiresReview'='true'::jsonb AND p->'commissionCents'='0'::jsonb
   AND p->'additionalPixCents'='0'::jsonb AND p->'mayIssueAdditionalPix'='false'::jsonb
   AND p->>'policyVersion'='hml-v1' AND NEW.ride_status='CANCELLED' AND NEW.payment_status='REVIEW_REQUIRED') IS NOT TRUE
 THEN RAISE EXCEPTION 'HML proposal financial invariant'; END IF;
 IF prev IS NULL THEN
   IF (ev->>'type'='CANCELLATION_PROPOSAL_RECORDED' AND ev->>'actorRole'='reviewer' AND ev->>'actorId'='hml-reviewer'
     AND p->>'proposalId'=ev->>'eventId' AND p->>'rideVersion'=OLD.version::text
     AND p->>'recordedVersion'=NEW.version::text AND p->>'recordedAt'=NEW.updated_at::text
     AND p->'driverAcceptedAt'='null'::jsonb AND p->'passengerAcceptedAt'='null'::jsonb
     AND ev->'details'->'proposal'=p AND ev->'details'->'authorization'='false'::jsonb
     AND OLD.ride_status='CANCELLED' AND OLD.payment_status='REVIEW_REQUIRED'
     AND OLD.data->>'reviewReason'='STATIC_QR_MAY_REMAIN_PAYABLE'
     AND OLD.data->>'driverDeclaredAmountCents'=OLD.fare_cents::text
     AND OLD.data->'refund'='null'::jsonb AND OLD.data->'disputeReason'='null'::jsonb
     AND OLD.data->'paymentClaimLate'='false'::jsonb) IS NOT TRUE
   THEN RAISE EXCEPTION 'HML proposal recording invariant'; END IF;
 ELSE
   IF (p-'driverAcceptedAt'-'passengerAcceptedAt') IS DISTINCT FROM (prev-'driverAcceptedAt'-'passengerAcceptedAt')
   THEN RAISE EXCEPTION 'HML proposal immutable'; END IF;
   role_name := ev->>'actorRole'; actor := ev->>'actorId';
   IF role_name='driver' AND actor=NEW.driver_id THEN
      ack_field:='driverAcceptedAt'; other_field:='passengerAcceptedAt';
   ELSIF role_name='passenger' AND actor=NEW.passenger_id THEN
      ack_field:='passengerAcceptedAt'; other_field:='driverAcceptedAt';
   ELSE RAISE EXCEPTION 'HML proposal acknowledgment actor mismatch'; END IF;
   ack_count := (CASE WHEN prev->'driverAcceptedAt'='null'::jsonb THEN 0 ELSE 1 END)
             + (CASE WHEN prev->'passengerAcceptedAt'='null'::jsonb THEN 0 ELSE 1 END);
   IF (ev->>'type'='CANCELLATION_PROPOSAL_ACKNOWLEDGED'
     AND ev->'details'->>'proposalId'=p->>'proposalId'
     AND prev->ack_field='null'::jsonb AND p->>ack_field=NEW.updated_at::text
     AND p->other_field=prev->other_field
     AND OLD.version=(prev->>'recordedVersion')::int+ack_count
     AND OLD.data->>'reviewReason'='STATIC_QR_MAY_REMAIN_PAYABLE'
     AND OLD.data->'refund'='null'::jsonb AND OLD.data->'disputeReason'='null'::jsonb
     AND OLD.data->'paymentClaimLate'='false'::jsonb
     AND ev->'details'->'authorization'='false'::jsonb) IS NOT TRUE
   THEN RAISE EXCEPTION 'HML proposal acknowledgment invariant'; END IF;
 END IF;
 RETURN NEW;
END $$;
LOCK TABLE ride_direct_pix IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM ride_direct_pix WHERE NULLIF(data->'cancellationProposal','null'::jsonb) IS NOT NULL)
 THEN RAISE EXCEPTION 'Existing HML proposals require migration review'; END IF;
END $$;
CREATE TRIGGER ride_pix_proposal_guard BEFORE INSERT OR UPDATE ON ride_direct_pix
 FOR EACH ROW EXECUTE FUNCTION ride_pix_proposal_guard();
COMMIT;
