#!/usr/bin/env python3
"""Read-only binding of monthly TEST receipt to reservation and webhook inbox."""
import hashlib
import json
import os
import pathlib
import pwd
import re
import sqlite3
import stat
import subprocess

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
        "RESULTADOS_MENSALIDADE_9990":count("SELECT COUNT(*) FROM mp_hml_lookup_results WHERE resource_key=?",(new[2],))}

def self_test():
    with sqlite3.connect(":memory:") as db:
        db.executescript("""
        CREATE TABLE mp_hml_webhook_resources(resource_key TEXT PRIMARY KEY,order_id TEXT);
        CREATE TABLE mp_hml_webhook_deliveries(resource_key TEXT);
        CREATE TABLE mp_hml_lookup_claims(resource_key TEXT);
        CREATE TABLE mp_hml_lookup_results(resource_key TEXT);
        """)
        old,new=("123","456","ORDOLD"),("123","456","ORDNEW")
        for scope in (old,new):
            k=digest(["apois-pay","mp-orders-hml-resource-v1",*scope])
            if scope==new:
                a=inspect(db,old,new)
                assert a["NOTIFICACOES_PIX_50"]==1 and a["RECURSO_MENSALIDADE_9990"] is False
            db.execute("INSERT INTO mp_hml_webhook_resources VALUES (?,?)",(k,scope[2]))
            db.execute("INSERT INTO mp_hml_webhook_deliveries VALUES (?)",(k,))
        a=inspect(db,old,new)
        assert a["NOTIFICACOES_MENSALIDADE_9990"]==1 and a["RECURSO_MENSALIDADE_9990"] is True
        assert a["NOTIFICACOES_OUTROS_RECURSOS"]==0 and a["CONSULTAS_MENSALIDADE_9990"]==0
    print("PAY95_SELF_TEST_OK")

def main():
    self_test()
    require(os.geteuid()==0,"ROOT_REQUIRED")
    require(subprocess.check_output(["hostname","-s"],text=True).strip()=="apois-cartografia-hml","UNEXPECTED_HOST")
    old=verified_scope()
    monthly=monthly_scope(old)
    print("PAY95_RESERVA_E_RECIBO_COMPATIVEIS")
    with sqlite3.connect(DB.as_uri()+"?mode=ro",uri=True,timeout=5) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        result=inspect(db,old,monthly)
    for k,v in result.items():
        print(k+"="+(str(v).lower() if isinstance(v,bool) else str(v)))
    print("PAY95_VERIFICACAO_CONCLUIDA")

if __name__=="__main__":
    try:
        main()
    except Blocked as e:
        print("PAY95_BLOCKED:"+str(e))
        raise SystemExit(1)
    except Exception:
        print("PAY95_BLOCKED:READ_ONLY_VERIFICATION_FAILED")
        raise SystemExit(1)
