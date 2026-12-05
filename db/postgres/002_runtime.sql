\set ON_ERROR_STOP on
\getenv app_password APOIS_PAY_HML_APP_PASSWORD
DO $$ BEGIN
  IF current_database() <> 'apois_pay_hml' THEN RAISE EXCEPTION 'Banco não autorizado'; END IF;
END $$;
BEGIN;
CREATE ROLE apois_pay_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'app_password';
GRANT apois_pay_runtime TO apois_pay_app;
GRANT CONNECT ON DATABASE apois_pay_hml TO apois_pay_app;
COMMIT;
