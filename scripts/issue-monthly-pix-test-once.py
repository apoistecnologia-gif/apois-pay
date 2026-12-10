#!/usr/bin/env python3
"""One experimental TEST order, isolated from the running PAY service.

Only the explicitly authorized R$99.90 test scenario. Never pay the returned QR.
No automatic retries; an uncertain attempt remains blocked for manual review.
"""
import datetime
import fcntl
import getpass
import hashlib
import json
import os
import pathlib
import pwd
import re
import stat
import subprocess
import sys
import urllib.error
import urllib.request
import warnings

ROOT = pathlib.Path("/var/lib/apois-pay-monthly-test-20261210")
SCOPE = ".apois-pay-mp-verified-scope.json"
REFERENCE = "hml-mp-pix-20261209-01"
ORIGIN = "https://api.mercadopago.com"
AMOUNT = "99.90"
MAX_BODY = 1048576
INPUT = {"partnerId":"hml-mp-monthly-test-20261210", "period":"2026-12",
         "dueDate":"2026-12-15", "planId":"driver", "provider":"mercadopago"}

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



class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def request_once(method, path, token, body=None, idem=None):
    require((method == "GET" and re.fullmatch(r"/v1/orders/ORD[A-Za-z0-9]{1,77}", path)) or
            (method == "POST" and path == "/v1/orders" and body is not None and
             isinstance(idem, str) and re.fullmatch(r"[a-f0-9]{64}", idem)), "REQUEST_SCOPE")
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    if method == "POST":
        headers.update({"Content-Type": "application/json", "X-Idempotency-Key": idem})
    req = urllib.request.Request(ORIGIN + path, data=body, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(req, timeout=15) as response:
            status = response.status
            data = response.read(MAX_BODY + 1)
    except urllib.error.HTTPError as e:
        status = e.code
        e.close()
        return status, None
    except Exception:
        return None, None
    if len(data) > MAX_BODY:
        return status, None
    try:
        obj = json.loads(data)
    except (ValueError, UnicodeError):
        return status, None
    return status, obj if type(obj) is dict else None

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

def exclusive_json(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(data, out, separators=(",",":"))
        out.write("\n")
        out.flush()
        os.fsync(out.fileno())
    dfd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(dfd)
    finally:
        os.close(dfd)

def plan():
    # Use the tested repository modules from a pinned, separate checkout.
    checkout = pathlib.Path(__file__).resolve().parent.parent
    bridge = """
import {openStore} from './src/store.mjs';
import {prepareReservedMonthlyPix} from './src/mercadopago-reserved-monthly.mjs';
const store=openStore(process.argv[1]);
try {
 const input=JSON.parse(process.argv[2]);
 const reservation=store.reserveMonthlyPix(input);
 const preview=await prepareReservedMonthlyPix(store,reservation.reference);
 console.log(JSON.stringify(preview));
} finally {store.close();}
"""
    p = subprocess.run(["/usr/local/bin/node","--input-type=module","-e",bridge,
                        str(ROOT/"reservation.sqlite"),json.dumps(INPUT,separators=(",",":"))],
                       cwd=checkout, env={"PATH":"/usr/local/bin:/usr/bin:/bin"},
                       capture_output=True,text=True,timeout=45)
    require(p.returncode == 0, "RESERVATION_PREPARATION_FAILED")
    obj = json.loads(p.stdout)
    require(obj.get("reservationVerified") is True and obj.get("networkAllowed") is False and
            obj.get("issuanceEnabled") is False and obj.get("amountCents") == 9990 and
            obj.get("method") == "POST" and obj.get("path") == "/v1/orders" and
            re.fullmatch(r"[a-f0-9]{64}",obj.get("idempotencyKey","")) and
            re.fullmatch(r"hml-mp-[a-f0-9]{32}",obj.get("externalReference","")) and
            obj.get("body") == {"type":"online","external_reference":obj["externalReference"],
            "total_amount":AMOUNT,"processing_mode":"automatic",
            "payer":{"email":"test_payer@example.com","first_name":"APRO"},
            "transactions":{"payments":[{"amount":AMOUNT,
            "payment_method":{"id":"pix","type":"bank_transfer"}}]}}, "PLAN_SCOPE")
    return obj

def self_test():
    sample = {"id":"ORDTEST1","external_reference":"hml-mp-example","type":"online",
        "processing_mode":"automatic","country_code":"BRA","total_amount":AMOUNT,
        "user_id":"456","integration_data":{"application_id":"123"},"live_mode":False,
        "status":"action_required","status_detail":"waiting_transfer","transactions":{"payments":[{
        "id":"PAYTEST1","amount":AMOUNT,"status":"action_required","status_detail":"waiting_transfer",
        "payment_method":{"id":"pix","type":"bank_transfer"}}]}}
    assert shape(sample,"123","456","hml-mp-example",AMOUNT)["assessment"] == "waiting_transfer"
    for patch in ({"live_mode":True},{"total_amount":"50.00"},{"user_id":"999"},
                  {"external_reference":"other"},{"status":"processed"}):
        assert shape({**sample,**patch},"123","456","hml-mp-example",AMOUNT) is None
    print("PAY92_SELF_TEST_OK")

def main():
    self_test()
    if sys.argv[1:] == ["--self-test"]:
        return
    require(not sys.argv[1:], "ARGUMENTS_NOT_ALLOWED")
    require(os.geteuid() == 0, "ROOT_REQUIRED")
    require(subprocess.check_output(["hostname","-s"],text=True).strip() == "apois-cartografia-hml","UNEXPECTED_HOST")
    os.umask(0o077)
    try:
        ROOT.mkdir(mode=0o700)
    except FileExistsError:
        pass
    st = ROOT.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o700,"STATE_DIRECTORY_UNSAFE")
    with os.fdopen(os.open(ROOT/"lock",os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600),"w") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(not os.path.lexists(ROOT/"attempt.json") and not os.path.lexists(ROOT/"receipt.json"),"ATTEMPT_ALREADY_RESERVED_NO_RETRY")
        app,seller,old_order = verified_scope()
        preview = plan()
        print("PAY92_RESERVATION_READY",flush=True)
        require(sys.stdin.isatty(),"PRIVATE_TERMINAL_REQUIRED")
        print("Confirme a aplicação APOIS PAY na aba Credenciais de teste, nunca Produção.",flush=True)
        require(input("Digite TESTE para confirmar a origem da credencial: ").strip() == "TESTE","TEST_ORIGIN_NOT_CONFIRMED")
        warnings.simplefilter("error",getpass.GetPassWarning)
        token = getpass.getpass("Access Token de TESTE (entrada oculta): ")
        require(re.fullmatch(r"[!-~]{16,512}",token),"TOKEN_FORMAT")
        # Necessary preflight for the newly entered credential: verify it can access
        # the previously independently scoped test order. Not an additional payment.
        status, old = request_once("GET","/v1/orders/"+old_order,token)
        require(status == 200 and shape(old,app,seller,REFERENCE,"50.00",old_order) is not None,
                "TEST_CREDENTIAL_SCOPE_NOT_CONFIRMED")
        print("PAY92_PREVIOUS_TEST_SCOPE_MATCHED",flush=True)
        attempt = {"reference":preview["externalReference"],"reservation":preview["reference"],
                   "snapshotHash":preview["snapshotHash"],"idempotencyKey":preview["idempotencyKey"],
                   "amount":AMOUNT,"applicationId":app,"sellerId":seller,
                   "startedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "authorization":"owner-test-once-20261210","state":"attempt_reserved_no_retry"}
        exclusive_json(ROOT/"attempt.json",attempt)
        body = json.dumps(preview["body"],separators=(",",":")).encode()
        status, obj = request_once("POST","/v1/orders",token,body,preview["idempotencyKey"])
        token = None
        valid = shape(obj,app,seller,preview["externalReference"],AMOUNT)
        accepted = status == 201 and valid is not None and valid["orderId"] != old_order
        receipt = {"httpStatus":status,"responseScopeMatches":accepted,
                   "assessment":valid["assessment"] if accepted else "manual_review_no_retry",
                   "productionEnabled":False,"settled":False,"accessGranted":False}
        if accepted:
            receipt.update({"orderId":valid["orderId"],"paymentId":valid["paymentId"],
                            "applicationId":app,"sellerId":seller,
                            "reference":preview["externalReference"],"amount":AMOUNT})
        exclusive_json(ROOT/"receipt.json",receipt)
        print("HTTP_STATUS="+str(status if status is not None else "UNKNOWN"))
        print("ORDER_RESPONSE_MATCHES="+str(accepted).lower())
        print("ASSESSMENT="+receipt["assessment"])
        print("QR_PRESENT="+str(bool(accepted and valid["qrPresent"])).lower())
        print("QR_IMAGE_PRESENT="+str(bool(accepted and valid["qrImagePresent"])).lower())
        print("PAY92_NO_AUTOMATIC_RETRY")
        print("PAY92_NO_ACCESS_GRANTED")
        print("PAY92_TEST_ATTEMPT_RECORDED")
        if not accepted:
            raise Blocked("UNCERTAIN_OR_REJECTED_NO_RETRY")

if __name__ == "__main__":
    try:
        main()
    except Blocked as e:
        print("PAY92_BLOCKED:"+str(e))
        raise SystemExit(1)
    except BaseException:
        print("PAY92_BLOCKED:LOCAL_OR_UNCERTAIN_FAILURE_DO_NOT_RETRY")
        raise SystemExit(1)
