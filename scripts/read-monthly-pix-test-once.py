#!/usr/bin/env python3
"""Read-only independent GET of the already issued monthly TEST order, plus inbox snapshot."""
import hashlib
import json
import os
import pathlib
import pwd
import re
import sqlite3
import stat
import subprocess
import getpass
import sys
import warnings
import urllib.request
import urllib.error

ROOT = pathlib.Path("/var/lib/apois-pay-monthly-test-20261210")
DB = pathlib.Path("/var/lib/apois-pay/apois-pay.sqlite")
SCOPE = ".apois-pay-mp-verified-scope.json"
REFERENCE = "hml-mp-pix-20261209-01"

class Blocked(Exception):
    pass

def require(ok, reason):
    if not ok:
        raise Blocked(reason)

def private_read(path, owners, max_size):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
        st = os.fstat(f.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_uid in owners and
                stat.S_IMODE(st.st_mode) == 0o600 and st.st_size <= max_size,
                "PRIVATE_FILE_PERMISSIONS_OR_SIZE")
        return f.read(max_size + 1)

def field(obj, names):
    values = {str(obj[k]) for k in names if k in obj and type(obj[k]) in (str, int)}
    require(len(values) == 1, "PRIVATE_SCOPE_FIELD_MISSING_OR_AMBIGUOUS")
    return values.pop()

def verified_scope():
    user = os.environ.get("SUDO_USER")
    account = pwd.getpwnam(user) if user else pwd.getpwuid(os.getuid())
    paths = dict.fromkeys([pathlib.Path(account.pw_dir) / SCOPE, pathlib.Path("/root") / SCOPE])
    found = []
    for p in paths:
        if not p.exists() and not p.is_symlink():
            continue
        data = json.loads(private_read(p, {0, account.pw_uid}, 16384))
        require(type(data) is dict, "PRIVATE_SCOPE_FORMAT")
        scope = data.get("expected", data)
        require(type(scope) is dict, "PRIVATE_SCOPE_FORMAT")
        app = field(scope, ("applicationId", "application_id"))
        seller = field(scope, ("sellerId", "seller_id", "userId", "user_id"))
        order = field(scope, ("orderId", "order_id"))
        reference = field(scope, ("reference", "external_reference", "externalReference"))
        require(reference == REFERENCE and
                all(re.fullmatch(r"[1-9][0-9]{0,19}", i) for i in (app, seller)) and
                re.fullmatch(r"ORD[A-Za-z0-9]{1,77}", order, re.I),
                "PRIVATE_SCOPE_UNEXPECTED")
        found.append((app, seller, order))
    require(found and len(set(found)) == 1, "PRIVATE_SCOPE_UNAVAILABLE_OR_CONFLICTING")
    return found[0]



def digest(parts):
    return hashlib.sha256(json.dumps(parts,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()

def monthly_scope(previous):
    st = ROOT.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o700,"STATE_DIRECTORY_UNSAFE")
    attempt = json.loads(private_read(ROOT/"attempt.json",{0},16384))
    receipt = json.loads(private_read(ROOT/"receipt.json",{0},16384))
    app,seller,old_order = previous
    partner,period,due = "hml-mp-monthly-test-20261210","2026-12","2026-12-15"
    obligation = digest(["apois-pay","monthly-obligation","v1","driver",partner,period])
    snapshot = digest(["apois-pay","monthly-snapshot","v1",obligation,due,9990,"2026-11-23","mercadopago"])
    ref = "hml-monthly-"+obligation[:32]
    ext = "hml-mp-"+obligation[:32]
    idem = hashlib.sha256(("apois-pay:mp:monthly-pix:v1:"+snapshot).encode()).hexdigest()
    require(all(attempt.get(k)==v for k,v in {
        "reference":ext,"reservation":ref,"snapshotHash":snapshot,"idempotencyKey":idem,
        "amount":"99.90","applicationId":app,"sellerId":seller,
        "authorization":"owner-test-once-20261210","state":"attempt_reserved_no_retry"}.items()),"ATTEMPT_SCOPE_MISMATCH")
    require(all(receipt.get(k)==v for k,v in {
        "httpStatus":201,"responseScopeMatches":True,"reference":ext,"amount":"99.90",
        "applicationId":app,"sellerId":seller,"productionEnabled":False,
        "settled":False,"accessGranted":False}.items()),"RECEIPT_SCOPE_MISMATCH")
    order,payment=receipt.get("orderId"),receipt.get("paymentId")
    require(isinstance(order,str) and re.fullmatch(r"ORD[A-Za-z0-9]{1,77}",order) and order!=old_order
        and isinstance(payment,str) and re.fullmatch(r"PAY[A-Za-z0-9_-]{1,77}",payment),"RECEIPT_IDS_INVALID")
    with sqlite3.connect((ROOT/"reservation.sqlite").as_uri()+"?mode=ro",uri=True,timeout=5) as db:
        db.execute("PRAGMA query_only=ON")
        row=db.execute("""SELECT s.partner_id,s.period,s.due_date,s.amount_cents,
              m.provider,m.obligation_key,m.snapshot_hash,m.external_reference
              FROM monthly_pix_reservations m JOIN c6_subscriptions s USING(reference)
              WHERE m.reference=?""",(ref,)).fetchone()
        require(row==(partner,period,due,9990,"mercadopago",obligation,snapshot,ext),"RESERVATION_MISMATCH")
    return app,seller,order

def inspect(db,previous,monthly):
    count=lambda sql,args=():db.execute(sql,args).fetchone()[0]
    def resource(scope):
        key=digest(["apois-pay","mp-orders-hml-resource-v1",*scope])
        n=count("SELECT COUNT(*) FROM mp_hml_webhook_resources WHERE resource_key=? AND order_id=?",(key,scope[2]))
        d=count("SELECT COUNT(*) FROM mp_hml_webhook_deliveries d JOIN mp_hml_webhook_resources r USING(resource_key) WHERE r.resource_key=? AND r.order_id=?",(key,scope[2]))
        return n,d,key
    old=resource(previous)
    new=resource(monthly)
    total=count("SELECT COUNT(*) FROM mp_hml_webhook_deliveries")
    return {"RECURSOS":count("SELECT COUNT(*) FROM mp_hml_webhook_resources"),
        "NOTIFICACOES":total,"NOTIFICACOES_PIX_50":old[1],
        "RECURSO_MENSALIDADE_9990":new[0]==1,"NOTIFICACOES_MENSALIDADE_9990":new[1],
        "NOTIFICACOES_OUTROS_RECURSOS":total-old[1]-new[1],
        "CONSULTAS_MENSALIDADE_9990":count("SELECT COUNT(*) FROM mp_hml_lookup_claims WHERE resource_key=?",(new[2],)),
        "RESULTADOS_MENSALIDADE_9990":count("SELECT COUNT(*) FROM mp_hml_lookup_results r JOIN mp_hml_lookup_claims c ON c.token=r.token WHERE c.resource_key=?",(new[2],))}

def self_test():
    # Exact inbox/journal DDL extracted from installed commit 53c0f2a6.
    with sqlite3.connect(":memory:") as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript("""
CREATE TABLE IF NOT EXISTS mp_hml_webhook_resources(
 resource_key TEXT PRIMARY KEY NOT NULL CHECK(length(resource_key)=64 AND resource_key NOT GLOB '*[^0-9a-f]*'),
 order_id TEXT NOT NULL CHECK(length(order_id) BETWEEN 4 AND 80 AND upper(substr(order_id,1,3))='ORD' AND order_id NOT GLOB '*[^A-Za-z0-9]*'),
 created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mp_hml_webhook_deliveries(
 delivery_key TEXT PRIMARY KEY NOT NULL CHECK(length(delivery_key)=64 AND delivery_key NOT GLOB '*[^0-9a-f]*'),
 resource_key TEXT NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS mp_hml_webhook_deliveries_resource ON mp_hml_webhook_deliveries(resource_key);
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_update BEFORE UPDATE ON mp_hml_webhook_resources BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_delete BEFORE DELETE ON mp_hml_webhook_resources BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_replace BEFORE INSERT ON mp_hml_webhook_resources WHEN EXISTS(SELECT 1 FROM mp_hml_webhook_resources WHERE resource_key=NEW.resource_key) BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_update BEFORE UPDATE ON mp_hml_webhook_deliveries BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_delete BEFORE DELETE ON mp_hml_webhook_deliveries BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_replace BEFORE INSERT ON mp_hml_webhook_deliveries WHEN EXISTS(SELECT 1 FROM mp_hml_webhook_deliveries WHERE delivery_key=NEW.delivery_key) BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;
  CREATE TABLE IF NOT EXISTS mp_hml_lookup_claims(
 resource_key TEXT NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 attempt_no INTEGER NOT NULL CHECK(attempt_no>0),
 token TEXT NOT NULL UNIQUE,
 generation INTEGER NOT NULL CHECK(generation>0),
 claimed_ms INTEGER NOT NULL CHECK(claimed_ms>=0),
 expires_ms INTEGER NOT NULL CHECK(expires_ms=claimed_ms+30000),
 PRIMARY KEY(resource_key,attempt_no));
CREATE TABLE IF NOT EXISTS mp_hml_lookup_results(
 token TEXT PRIMARY KEY NOT NULL REFERENCES mp_hml_lookup_claims(token),
 outcome TEXT NOT NULL CHECK(outcome IN('inspection_recorded','manual_review','retry_required')),
 completed_ms INTEGER NOT NULL CHECK(completed_ms>=0));
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_guard BEFORE INSERT ON mp_hml_lookup_claims WHEN NEW.generation<>(SELECT count(*) FROM mp_hml_webhook_deliveries WHERE resource_key=NEW.resource_key) OR NEW.attempt_no<>(SELECT coalesce(max(attempt_no),0)+1 FROM mp_hml_lookup_claims WHERE resource_key=NEW.resource_key) OR EXISTS(SELECT 1 FROM mp_hml_lookup_claims WHERE token=NEW.token) BEGIN SELECT RAISE(ABORT,'lookup claim conflict'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_guard BEFORE INSERT ON mp_hml_lookup_results WHEN NOT EXISTS(SELECT 1 FROM mp_hml_lookup_claims c WHERE c.token=NEW.token AND NEW.completed_ms>=c.claimed_ms AND NEW.completed_ms<c.expires_ms AND c.attempt_no=(SELECT max(attempt_no) FROM mp_hml_lookup_claims WHERE resource_key=c.resource_key)) OR EXISTS(SELECT 1 FROM mp_hml_lookup_results WHERE token=NEW.token) BEGIN SELECT RAISE(ABORT,'lookup result conflict'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_no_update BEFORE UPDATE ON mp_hml_lookup_claims BEGIN SELECT RAISE(ABORT,'lookup claim immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_no_delete BEFORE DELETE ON mp_hml_lookup_claims BEGIN SELECT RAISE(ABORT,'lookup claim immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_no_update BEFORE UPDATE ON mp_hml_lookup_results BEGIN SELECT RAISE(ABORT,'lookup result immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_no_delete BEFORE DELETE ON mp_hml_lookup_results BEGIN SELECT RAISE(ABORT,'lookup result immutable'); END;
        """)
        old,new=("123","456","ORDOLD"),("123","456","ORDNEW")
        keys=[]
        for scope in (old,new):
            k=digest(["apois-pay","mp-orders-hml-resource-v1",*scope])
            keys.append(k)
            if scope==new:
                a=inspect(db,old,new)
                assert a["NOTIFICACOES_PIX_50"]==1 and a["RECURSO_MENSALIDADE_9990"] is False
            db.execute("INSERT INTO mp_hml_webhook_resources VALUES (?,?,?)",(k,scope[2],"2026-12-10T00:00:00Z"))
            db.execute("INSERT INTO mp_hml_webhook_deliveries VALUES (?,?,?)",(digest(["delivery",k]),k,"2026-12-10T00:00:00Z"))
        a=inspect(db,old,new)
        assert a["NOTIFICACOES_MENSALIDADE_9990"]==1 and a["RECURSO_MENSALIDADE_9990"] is True
        assert a["NOTIFICACOES_OUTROS_RECURSOS"]==0 and a["CONSULTAS_MENSALIDADE_9990"]==0 and a["RESULTADOS_MENSALIDADE_9990"]==0
        for i,key in enumerate(keys):
            token="00000000-0000-4000-8000-"+str(i+1).zfill(12)
            db.execute("INSERT INTO mp_hml_lookup_claims VALUES (?,?,?,?,?,?)",(key,1,token,1,1000,31000))
            db.execute("INSERT INTO mp_hml_lookup_results VALUES (?,?,?)",(token,"inspection_recorded",2000))
            result=inspect(db,old,new)
            assert result["CONSULTAS_MENSALIDADE_9990"]==i and result["RESULTADOS_MENSALIDADE_9990"]==i
    print("PAY96_SELF_TEST_REAL_SCHEMA_OK")


def account(value):
    return str(value) if type(value) in (str, int) else ""

def shape(obj, app, seller, reference, amount, expected_order=None):
    if type(obj) is not dict:
        return None
    order = obj.get("id")
    integration = obj.get("integration_data")
    tx = obj.get("transactions")
    if type(integration) is not dict or type(tx) is not dict:
        return None
    payments = tx.get("payments")
    if type(payments) is not list or len(payments) != 1 or type(payments[0]) is not dict:
        return None
    p = payments[0]
    payment = p.get("id")
    method = p.get("payment_method")
    if not (isinstance(order, str) and re.fullmatch(r"ORD[A-Za-z0-9]{1,77}", order) and
            isinstance(payment, str) and re.fullmatch(r"PAY[A-Za-z0-9_-]{1,77}", payment) and
            (expected_order is None or order == expected_order) and
            account(integration.get("application_id")) == app and account(obj.get("user_id")) == seller and
            obj.get("external_reference") == reference and obj.get("type") == "online" and
            obj.get("processing_mode") == "automatic" and obj.get("country_code") == "BRA" and
            obj.get("total_amount") == amount and p.get("amount") == amount and
            obj.get("live_mode") is not True and type(method) is dict and
            method.get("id") == "pix" and method.get("type") == "bank_transfer" and
            tx.get("refunds", []) == [] and p.get("refunded_amount", "0.00") == "0.00"):
        return None
    pair = (obj.get("status"), obj.get("status_detail"), p.get("status"), p.get("status_detail"))
    states = {("action_required","waiting_transfer","action_required","waiting_transfer"):"waiting_transfer",
              ("processing","in_process","processing","in_process"):"processing",
              ("processed","accredited","processed","accredited"):"credited_shape_only"}
    if pair not in states:
        return None
    if states[pair] == "credited_shape_only" and (
        obj.get("total_paid_amount", amount) != amount or p.get("paid_amount", amount) != amount):
        return None
    return {"orderId":order, "paymentId":payment, "assessment":states[pair],
            "liveModeFalse":obj.get("live_mode") is False,
            "qrPresent":isinstance(method.get("qr_code"),str) and bool(method["qr_code"]),
            "qrImagePresent":isinstance(method.get("qr_code_base64"),str) and bool(method["qr_code_base64"])}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def read_order(order, token):
    require(re.fullmatch(r"ORD[A-Za-z0-9]{1,77}",order),"ORDER_SCOPE")
    req=urllib.request.Request("https://api.mercadopago.com/v1/orders/"+order,
        headers={"Authorization":"Bearer "+token,"Accept":"application/json"},method="GET")
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    try:
        with opener.open(req,timeout=15) as res:
            status=res.status
            data=res.read(1048577)
    except urllib.error.HTTPError as e:
        status=e.code
        e.close()
        return status,None
    except Exception:
        return None,None
    if len(data)>1048576:
        return status,None
    try:
        obj=json.loads(data)
        return status,obj if type(obj) is dict else None
    except (ValueError,UnicodeError):
        return status,None

def assess(obj, expected):
    valid=shape(obj,expected["applicationId"],expected["sellerId"],
        expected["reference"],"99.90",expected["orderId"])
    if valid is None or valid["paymentId"]!=expected["paymentId"]:
        return {"RESPONSE_SCOPE_MATCHES":False,"ASSESSMENT":"manual_review",
                "PAID_AMOUNTS_EXPLICIT_MATCH":False,"LIVE_MODE_FALSE":False}
    p=obj["transactions"]["payments"][0]
    paid=obj.get("total_paid_amount")=="99.90" and p.get("paid_amount")=="99.90"
    return {"RESPONSE_SCOPE_MATCHES":True,"ASSESSMENT":valid["assessment"],
            "PAID_AMOUNTS_EXPLICIT_MATCH":paid,"LIVE_MODE_FALSE":valid["liveModeFalse"]}

def test_assessment():
    expected={"applicationId":"123","sellerId":"456","reference":"hml-mp-example",
              "orderId":"ORDNEW","paymentId":"PAYNEW"}
    sample={"id":"ORDNEW","external_reference":"hml-mp-example","type":"online",
        "processing_mode":"automatic","country_code":"BRA","total_amount":"99.90",
        "total_paid_amount":"99.90","user_id":"456","integration_data":{"application_id":"123"},
        "live_mode":False,"status":"processed","status_detail":"accredited",
        "transactions":{"payments":[{"id":"PAYNEW","amount":"99.90","paid_amount":"99.90",
        "status":"processed","status_detail":"accredited",
        "payment_method":{"id":"pix","type":"bank_transfer"}}]}}
    a=assess(sample,expected)
    assert a["RESPONSE_SCOPE_MATCHES"] and a["ASSESSMENT"]=="credited_shape_only" and a["PAID_AMOUNTS_EXPLICIT_MATCH"]
    assert not assess(sample,{**expected,"paymentId":"PAYOTHER"})["RESPONSE_SCOPE_MATCHES"]
    assert not assess({**sample,"live_mode":True},expected)["RESPONSE_SCOPE_MATCHES"]
    assert not assess({**sample,"total_paid_amount":"50.00"},expected)["RESPONSE_SCOPE_MATCHES"]
    assert not assess({**sample,"transactions":{**sample["transactions"],"refunds":[{}]}},expected)["RESPONSE_SCOPE_MATCHES"]
    print("PAY98_GET_SELF_TEST_OK")

def main():
    self_test()
    test_assessment()
    if sys.argv[1:]==["--self-test"]:
        return
    require(not sys.argv[1:],"ARGUMENTS_NOT_ALLOWED")
    require(os.geteuid()==0,"ROOT_REQUIRED")
    require(subprocess.check_output(["hostname","-s"],text=True).strip()=="apois-cartografia-hml","UNEXPECTED_HOST")
    old=verified_scope()
    monthly=monthly_scope(old)
    receipt=json.loads(private_read(ROOT/"receipt.json",{0},16384))
    require((receipt["applicationId"],receipt["sellerId"],receipt["orderId"])==monthly,
            "RECEIPT_SCOPE_CHANGED")
    print("PAY98_RESERVA_E_RECIBO_COMPATIVEIS",flush=True)
    require(sys.stdin.isatty(),"PRIVATE_TERMINAL_REQUIRED")
    require(input("Digite TESTE para confirmar a origem da credencial: ").strip()=="TESTE",
            "TEST_ORIGIN_NOT_CONFIRMED")
    warnings.simplefilter("error",getpass.GetPassWarning)
    token=getpass.getpass("Access Token de TESTE (entrada oculta): ")
    require(re.fullmatch(r"[!-~]{16,512}",token),"TOKEN_FORMAT")
    status,obj=read_order(monthly[2],token)
    token=None
    result=assess(obj if status==200 else None,receipt)
    print("HTTP_STATUS="+str(status if status is not None else "UNKNOWN"))
    with sqlite3.connect(DB.as_uri()+"?mode=ro",uri=True,timeout=5) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        result.update(inspect(db,old,monthly))
    for k,v in result.items():
        print(k+"="+(str(v).lower() if isinstance(v,bool) else str(v)))
    print("PAY98_NO_NEW_ORDER_NO_ACCESS")
    print("PAY98_VERIFICACAO_CONCLUIDA")
    require(status==200 and result["RESPONSE_SCOPE_MATCHES"],"RESPONSE_REVIEW_REQUIRED")

if __name__=="__main__":
    try:
        main()
    except Blocked as e:
        print("PAY98_BLOCKED:"+str(e))
        raise SystemExit(1)
    except sqlite3.Error as e:
        print("PAY98_BLOCKED:SQLITE_"+getattr(e,"sqlite_errorname","ERROR"))
        raise SystemExit(1)
    except Exception:
        print("PAY98_BLOCKED:READ_ONLY_VERIFICATION_FAILED")
        raise SystemExit(1)
