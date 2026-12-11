#!/usr/bin/env bash
# PAY165: authenticated read-only projections on the installed simulation pilot.
# Only local login/logout audit state may change; no financial write routes.
set -Eeuo pipefail
umask 077
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ "$(id -u)" == 0 ]] || { echo PAY165_ROOT_REQUIRED; exit 2; }
unit=apois-pay-pilot.service
[[ "$(systemctl show -p FragmentPath --value "$unit")" == /etc/systemd/system/apois-pay-pilot.service ]]
[[ "$(systemctl show -p User --value "$unit")" == apois-pay-pilot ]]
[[ "$(systemctl show -p PrivateNetwork --value "$unit")" == yes ]]
[[ "$(systemctl show -p UnitFileState --value "$unit")" == static ]]
systemctl is-active --quiet "$unit"
pid=$(systemctl show -p MainPID --value "$unit")
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$(readlink "/proc/$pid/ns/net")" != "$(readlink /proc/self/ns/net)" ]]
nsenter -t "$pid" -n -- ip -o link show | awk 'NR==1 && $2=="lo:" {ok=1} END {exit !(NR==1 && ok)}'
[[ "$(nsenter -t "$pid" -n -- ss -lntH | awk '$4 ~ /:3216$/ {print $4}')" == '127.0.0.1:3216' ]]
[[ "$(git -C /opt/apois-pay-pilot rev-parse HEAD)" == ed4a30c333e29ed6381ab131030df85ef7d47d76 ]]
systemctl is-active --quiet apois-pay-hml.service
old_pid=$(systemctl show -p MainPID --value apois-pay-hml.service)
[[ "$old_pid" =~ ^[1-9][0-9]*$ && "$old_pid" != "$pid" ]]
nsenter -t "$pid" -n -- /usr/bin/python3 -I - "$pid" <<'PROBE_PY'
import hashlib, hmac, http.client, json, os, re, stat, struct, sys, time
from pathlib import Path
from urllib.parse import urlencode
stage = "scope"
session = None
try:
    # Validate only the dedicated pilot process. Never access the active PAY configuration.
    env = dict(p.split(b"=",1) for p in Path("/proc",sys.argv[1],"environ").read_bytes().split(b"\0") if p)
    expected = {b"PATH",b"HOME",b"NODE_ENV",b"APOIS_PAY_HML_MODE",
                b"APOIS_PAY_REQUIRE_FINANCIAL_PROFILE",b"APOIS_PAY_STORAGE",b"APOIS_PAY_DB",
                b"PORT",b"APOIS_PAY_SIMULATOR_WORKER",b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED",
                b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM",b"APOIS_PAY_HML_OPERATORS_JSON"}
    assert set(env) == expected
    assert env[b"APOIS_PAY_DB"] == b"/var/lib/apois-pay-pilot/pilot.sqlite"
    assert env[b"APOIS_PAY_STORAGE"] == b"sqlite"
    assert env[b"APOIS_PAY_HML_MODE"] == b"strict"
    assert env[b"PORT"] == b"3216"
    for key in (b"APOIS_PAY_SIMULATOR_WORKER",b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED",b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM"):
        assert env[key] == b"false"
    fd=os.open("/etc/apois-pay-pilot/operator.json",os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,"r",encoding="utf-8") as f:
        info=os.fstat(f.fileno())
        assert stat.S_ISREG(info.st_mode) and info.st_uid==0 and stat.S_IMODE(info.st_mode)==0o600
        op=json.load(f)
    assert set(op)=={"id","role","token","totpHex"}
    assert op["id"]=="hml-op-pilot" and op["role"]=="admin"
    assert re.fullmatch(r"[0-9a-f]{64}",op["token"]) and re.fullmatch(r"[0-9a-f]{40}",op["totpHex"])
    assert json.loads(env[b"APOIS_PAY_HML_OPERATORS_JSON"])==[op]
    def call(method,path,token=None,body=None):
        # Fixed local origin, no proxy, redirects, external hosts or arbitrary routes.
        assert path.split("?")[0] in {"/health","/v1/admin/session","/v1/admin/whoami","/v1/monthly-plans","/v1/monthly-validity-preview"}
        assert method in {"GET","POST","DELETE"}
        assert method=="GET" or path=="/v1/admin/session"
        conn=http.client.HTTPConnection("127.0.0.1",3216,timeout=5)
        headers={"Accept":"application/json"}
        if token: headers["Authorization"]="Bearer "+token
        if body is not None: headers["Content-Type"]="application/json"
        try:
            conn.request(method,path,body=json.dumps(body) if body is not None else None,headers=headers)
            response=conn.getresponse()
            raw=response.read(65537)
            assert len(raw)<=65536
            return response.status,json.loads(raw)
        finally: conn.close()
    stage="anonymous"
    assert call("GET","/health")== (200,{"mode":"simulation_only"})
    assert call("GET","/v1/monthly-plans")[0]==401
    assert call("GET","/v1/monthly-plans",op["token"])[0]==401
    print("PAY165_UNAUTHENTICATED_ACCESS_DENIED")
    stage="login"
    step=int(time.time())//30
    digest=hmac.new(bytes.fromhex(op["totpHex"]),struct.pack(">Q",step),hashlib.sha1).digest()
    offset=digest[-1]&15
    code=f"{(int.from_bytes(digest[offset:offset+4],'big')&0x7fffffff)%1000000:06d}"
    status,login=call("POST","/v1/admin/session",op["token"],{"code":code})
    assert status==200
    session=login["token"]
    assert re.fullmatch(r"session_[a-f0-9]{64}",session)
    assert login["operator"]=={"id":"hml-op-pilot","role":"admin"}
    assert call("GET","/v1/admin/whoami",session)==(200,{"role":"admin","operatorId":"hml-op-pilot","individual":True,"mode":"simulation_only"})
    print("PAY165_PILOT_OPERATOR_MFA_OK")
    stage="catalog"
    status,cat=call("GET","/v1/monthly-plans",session)
    assert status==200 and cat["mode"]=="simulation_only" and cat["currency"]=="BRL"
    assert cat["commissionBasisPoints"]==0
    driver=next(x for x in cat["plans"] if x["id"]=="driver")
    assert driver["monthlyCents"]==9990 and driver["legacyCents"]==[4990,5990]
    assert all(v is False for v in cat["controls"].values())
    print("PAY165_MONTHLY_CATALOG_9990_OK")
    stage="validity"
    cases=[
      ("expired","2027-02-10T15:30:00.000Z","hypothetical_valid","ready","waiting",False,False),
      ("missing","","missing","ready","waiting",False,False),
      ("renewed","2027-03-12T15:30:00.000Z","hypothetical_valid","ready","waiting",True,False),
      ("profile_pending","2027-03-12T15:30:00.000Z","hypothetical_valid","not_ready","waiting",False,False),
      ("active_ride","2027-02-10T15:30:00.000Z","hypothetical_valid","ready","active_ride",False,True),
    ]
    for name,paid,receipt,profile,ride,eligible,continues in cases:
        q=urlencode({"asOf":"2027-02-12T15:30:00.000Z","paidThrough":paid,"receipt":receipt,"profile":profile,"stage":ride})
        status,v=call("GET","/v1/monthly-validity-preview?"+q,session)
        assert status==200 and v["mode"]=="simulation_only"
        assert v["hypotheticalEligible"] is eligible and v["continueExistingRide"] is continues
        for k in ("accessGranted","enforcementEnabled","bankAuthenticated","blockNewWork","interruptActiveWork"):
            assert v[k] is False
        assert v["supportAvailable"] and v["historyAvailable"] and v["renewalAvailable"]
    print("PAY165_FIVE_HYPOTHETICAL_VALIDITY_CASES_OK")
    stage="logout"
    assert call("DELETE","/v1/admin/session",session)==(200,{"revoked":True})
    assert call("GET","/v1/monthly-plans",session)[0]==401
    session=None
    print("PAY165_SESSION_REVOKED")
except Exception:
    print("PAY165_PROBE_FAILED_STAGE="+stage)
    sys.exit(1)
finally:
    if session:
        try: call("DELETE","/v1/admin/session",session)
        except Exception: pass
PROBE_PY
systemctl is-active --quiet apois-pay-hml.service
[[ "$(systemctl show -p MainPID --value apois-pay-hml.service)" == "$old_pid" ]]
[[ "$(systemctl show -p MainPID --value "$unit")" == "$pid" ]]
echo PAY165_BOTH_SERVICES_PID_UNCHANGED
echo PAY165_PILOT_HTTP_PROBE_OK_NO_FINANCIAL_WRITES
