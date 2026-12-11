-- Disposable local Supabase only. Model of the identity relationship, not app migrations.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'postgres' OR to_regclass('auth.users') IS NULL THEN RAISE EXCEPTION 'LOCAL_AUTH_REQUIRED'; END IF;
END $$;
CREATE TABLE public.pay_identity_profiles (
 id uuid PRIMARY KEY, auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id), active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.pay_identity_drivers (
 id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.pay_identity_profiles(id)
);
CREATE TABLE public.pay_identity_memberships (
 driver_id uuid PRIMARY KEY REFERENCES public.pay_identity_drivers(id),
 contractual_fee_cents integer NOT NULL CHECK (contractual_fee_cents IN (4990,5990,9990)),
 internal_evidence_ref text NOT NULL
);
ALTER TABLE public.pay_identity_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pay_identity_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pay_identity_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pay_identity_profiles,public.pay_identity_drivers,public.pay_identity_memberships FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.pay_identity_profiles,public.pay_identity_drivers TO authenticated;
-- RLS isolates rows; column grants separately prevent exposure of internal evidence.
GRANT SELECT (driver_id,contractual_fee_cents) ON public.pay_identity_memberships TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.pay_identity_profiles,public.pay_identity_drivers,public.pay_identity_memberships TO service_role;
CREATE POLICY pay_identity_own_profile ON public.pay_identity_profiles FOR SELECT TO authenticated USING (active AND auth_user_id=(SELECT auth.uid()));
CREATE POLICY pay_identity_own_driver ON public.pay_identity_drivers FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.pay_identity_profiles p WHERE p.id=user_id AND p.active AND p.auth_user_id=(SELECT auth.uid())));
CREATE POLICY pay_identity_own_membership ON public.pay_identity_memberships FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.pay_identity_drivers d JOIN public.pay_identity_profiles p ON p.id=d.user_id WHERE d.id=driver_id AND p.active AND p.auth_user_id=(SELECT auth.uid())));
-- PAY156: display-only example inbox, not a settlement or delivery ledger.
CREATE TABLE public.pay_identity_notice_examples (
 id uuid PRIMARY KEY,
 driver_id uuid NOT NULL REFERENCES public.pay_identity_drivers(id),
 kind text NOT NULL CHECK (kind IN ('renewal_confirmed_example','renewal_pending_example')),
 scenario_only boolean NOT NULL DEFAULT true CHECK (scenario_only),
 UNIQUE (driver_id,kind)
);
ALTER TABLE public.pay_identity_notice_examples ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pay_identity_notice_examples FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.pay_identity_notice_examples TO authenticated;
GRANT SELECT,INSERT ON public.pay_identity_notice_examples TO service_role;
CREATE POLICY pay_identity_own_notice_example ON public.pay_identity_notice_examples
 FOR SELECT TO authenticated USING (EXISTS (
 SELECT 1 FROM public.pay_identity_drivers d JOIN public.pay_identity_profiles p ON p.id=d.user_id
 WHERE d.id=driver_id AND p.active AND p.auth_user_id=(SELECT auth.uid())
 ));
COMMIT;
