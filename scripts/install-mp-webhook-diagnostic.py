#!/usr/bin/env python3
"""Install only the reviewed HML diagnostic module; no secret or bank operation."""
import os
import pathlib
import stat
import hashlib
import subprocess
import tempfile
import fcntl
import sys
import time
import json

APP=pathlib.Path("/opt/apois-pay")
TARGET=APP/"src/mercadopago-webhook-ingress.mjs"
BACKUP=pathlib.Path("/var/lib/apois-pay/ingress.pre-pay102.mjs")
BASE="53c0f2a6655609aa46b8840d3ce43568a8cd3054"
OLD="0f21fc9c740b27c8b3e80f2664161babe88b843f"
NEW="44af825a1069b1eca5a86be266a43fb6c2c5fe66"
SERVICE="apois-pay-hml.service"
PUBLIC="https://pay-hml.apoisbrasil.com.br"
LOCAL="http://127.0.0.1:3215"
PROBE="/webhooks/mercadopago/orders/test?data.id=ORDHMLPROBE102&type=order"
ENV=pathlib.Path("/etc/apois-pay/apois-pay.env")
CART=pathlib.Path("/etc/nginx/conf.d/apois-cartografia-hml.conf")
PROXY=pathlib.Path("/etc/nginx/conf.d/apois-pay-hml.conf")

class Blocked(Exception): pass
def require(ok,reason):
    if not ok: raise Blocked(reason)
def run(*args):
    p=subprocess.run(args,capture_output=True,text=True,timeout=45)
    require(p.returncode==0,"COMMAND_FAILED_"+pathlib.Path(args[0]).name)
    return p.stdout.strip()
def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\x00"+data).hexdigest()
def hashes():
    return tuple(hashlib.sha256(p.read_bytes()).hexdigest() for p in (ENV,CART,PROXY))
def health():
    run("systemctl","is-active","--quiet",SERVICE)
    require(json.loads(run("curl","--noproxy","*","-fsS","--max-time","3",LOCAL+"/health"))=={"mode":"simulation_only"},"NOT_HML")
    listeners=run("ss","-H","-lnt","sport = :3215").splitlines()
    require(len(listeners)==1 and listeners[0].split()[3]=="127.0.0.1:3215","NOT_LOOPBACK")
def wait_health():
    for _ in range(25):
        try:
            health()
            return
        except Exception:
            time.sleep(1)
    raise Blocked("HEALTH_FAILED")
def status(url,post=False):
    args=["curl","--noproxy","*","-sS","--max-time","5","-o","/dev/null","-w","%{http_code}"]
    if post: args+=["-X","POST","-H","Content-Type: application/json","--data","{}"]
    return run(*args,url)
def atomic_replace(data,st):
    fd,tmp=tempfile.mkstemp(prefix=".pay102-",dir=TARGET.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),st.st_uid,st.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(st.st_mode))
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(tmp,TARGET)
        d=os.open(TARGET.parent,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(d)
        finally: os.close(d)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def main():
    require(os.geteuid()==0 and len(sys.argv)==2,"ROOT_AND_MODULE_REQUIRED")
    require(run("hostname","-s")=="apois-cartografia-hml","UNEXPECTED_HOST")
    os.umask(0o077)
    with open("/run/lock/apois-pay-diagnostic-102.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(run("git","-C",str(APP),"rev-parse","HEAD")==BASE,"UNEXPECTED_BASE")
        require(run("git","-C",str(APP),"diff","--name-only","HEAD")=="","RUNTIME_MODIFIED")
        st=TARGET.lstat()
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,"TARGET_UNSAFE")
        original=TARGET.read_bytes()
        candidate=pathlib.Path(sys.argv[1]).read_bytes()
        require(blob(original)==OLD and blob(candidate)==NEW,"MODULE_HASH_MISMATCH")
        require(not os.path.lexists(BACKUP),"BACKUP_EXISTS_DO_NOT_REPEAT")
        run("/usr/local/bin/node","--check",sys.argv[1])
        health()
        before=hashes()
        require(status(PUBLIC+"/admin")=="404","ADMIN_NOT_BLOCKED")
        require(status(LOCAL+PROBE,True)=="401" and status(PUBLIC+PROBE,True)=="401","BASELINE_AUTH_FAILED")
        fd=os.open(BACKUP,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,"wb") as f:
            f.write(original);f.flush();os.fsync(f.fileno())
        d=os.open(BACKUP.parent,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(d)
        finally: os.close(d)
        changed=False
        try:
            require(hashes()==before and blob(TARGET.read_bytes())==OLD,"BASELINE_CHANGED")
            changed=True
            atomic_replace(candidate,st)
            run("systemctl","restart",SERVICE)
            wait_health()
            since=run("date","-u","+%Y-%m-%d %H:%M:%S UTC")
            require(status(LOCAL+PROBE,True)=="401" and status(PUBLIC+PROBE,True)=="401","UNSIGNED_PROBE_NOT_REJECTED")
            require(status(PUBLIC+"/admin")=="404" and hashes()==before,"ISOLATION_CHANGED")
            journal=run("journalctl","-u",SERVICE,"--since",since,"--no-pager","-o","cat")
            require("PAY_MP_TEST_WEBHOOK_AUTH_REJECT signature_headers_invalid" in journal.splitlines(),"DIAGNOSTIC_NOT_OBSERVED")
            require(blob(TARGET.read_bytes())==NEW,"INSTALLED_HASH_MISMATCH")
            print("PAY102_DIAGNOSTIC_INSTALLED")
            print("PAY102_UNSIGNED_PROBE_REJECTED")
            print("PAY102_PRIVATE_REASON_CONFIRMED")
            print("PAY102_ENV_PROXY_CARTOGRAPHY_UNCHANGED")
            print("PAY102_AWAIT_MONTHLY_WEBHOOK_REDELIVERY")
        except BaseException:
            if changed:
                try:
                    require(blob(TARGET.read_bytes()) in (OLD,NEW),"TARGET_CHANGED")
                    atomic_replace(original,st)
                    run("systemctl","restart",SERVICE)
                    wait_health()
                    print("PAY102_ROLLBACK_OK")
                except BaseException:
                    print("PAY102_ROLLBACK_NEEDS_OPERATOR")
            raise
if __name__=="__main__":
    try: main()
    except Blocked as e:
        print("PAY102_BLOCKED:"+str(e));raise SystemExit(1)
    except BaseException:
        print("PAY102_BLOCKED:LOCAL_OPERATION_FAILED");raise SystemExit(1)
