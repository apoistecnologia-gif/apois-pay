#!/usr/bin/env python3
"""Owner-authorized TEST webhook enablement. No payment or provider API call."""
import fcntl
import getpass
import json
import os
import pathlib
import pwd
import re
import sqlite3
import stat
import subprocess
import tempfile
import time
import warnings

HOST = "pay-hml.apoisbrasil.com.br"
SERVICE = "apois-pay-hml.service"
APP = "/opt/apois-pay"
EXPECTED = "53c0f2a6655609aa46b8840d3ce43568a8cd3054"
ENV = pathlib.Path("/etc/apois-pay/apois-pay.env")
DB = pathlib.Path("/var/lib/apois-pay/apois-pay.sqlite")
SCOPE = ".apois-pay-mp-verified-scope.json"
PREFIX = "APOIS_PAY_MERCADOPAGO_TEST_"
ROUTE = "/webhooks/mercadopago/orders/test"
REFERENCE = "hml-mp-pix-20261209-01"

class Blocked(Exception):
    pass

def require(ok, reason):
    if not ok:
        raise Blocked(reason)

def run(*args):
    p = subprocess.run(args, capture_output=True, text=True, timeout=90, check=False)
    require(p.returncode == 0, "COMMAND_FAILED_" + pathlib.Path(args[0]).name.upper())
    return p.stdout.strip()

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

def atomic_env(content):
    fd, name = tempfile.mkstemp(prefix=".apois-pay-env-", dir=ENV.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            os.fchmod(f.fileno(), 0o600)
            os.fchown(f.fileno(), 0, 0)
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, ENV)
        dfd = os.open(ENV.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    finally:
        if os.path.exists(name):
            os.unlink(name)

def curl_code(url, post=False):
    args = ["curl", "--noproxy", "*", "-sS", "--max-time", "5",
            "-o", "/dev/null", "-w", "%{http_code}"]
    if post:
        args += ["-X", "POST", "-H", "Content-Type: application/json", "--data", "{}"]
    return run(*args, url)

def health():
    try:
        run("systemctl", "is-active", "--quiet", SERVICE)
        require(json.loads(run("curl", "--noproxy", "*", "-fsS", "--max-time", "3",
                               "http://127.0.0.1:3215/health")) == {"mode": "simulation_only"}, "NOT_HML")
        return run("ss", "-H", "-lnt", "sport = :3215").split()[3::5] == ["127.0.0.1:3215"]
    except (Blocked, ValueError, IndexError, subprocess.TimeoutExpired):
        return False

def wait_health():
    for _ in range(25):
        if health():
            return
        time.sleep(1)
    raise Blocked("PAY_HEALTH_FAILED")

def inbox_counts():
    with sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True, timeout=5) as conn:
        conn.execute("PRAGMA query_only=ON")
        return tuple(conn.execute("SELECT count(*) FROM " + t).fetchone()[0]
                     for t in ("mp_hml_webhook_resources", "mp_hml_webhook_deliveries"))

def main():
    require(os.geteuid() == 0, "ROOT_REQUIRED")
    require(run("hostname", "-s") == "apois-cartografia-hml", "UNEXPECTED_HOST")
    with open("/run/lock/apois-pay-mp-test-enable.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(run("git", "-C", APP, "rev-parse", "HEAD") == EXPECTED, "UNEXPECTED_RUNTIME")
        require(run("git", "-C", APP, "diff", "--name-only", "HEAD") == "", "RUNTIME_MODIFIED")
        require(health(), "PAY_NOT_READY_OR_NOT_LOOPBACK")
        public = "https://" + HOST
        local = "http://127.0.0.1:3215"
        require(curl_code(public + "/admin") == "404", "ADMIN_NOT_BLOCKED")
        # Deliberately unsigned, invented HML identifier. No provider API calls.
        probe = ROUTE + "?data.id=ORDHMLPROBE83&type=order"
        require(curl_code(local + probe, True) == "404" and
                curl_code(public + probe, True) == "404", "WEBHOOK_NOT_DISABLED")
        original = private_read(ENV, {0}, 65536)
        lines = original.decode("utf-8").splitlines(keepends=True)
        values = {}
        positions = {}
        for n, line in enumerate(lines):
            key, sep, val = line.rstrip("\r\n").partition("=")
            if sep:
                require(key not in positions, "ENV_DUPLICATE_KEY")
                positions[key], values[key] = n, val
        for key, expected in {
            "APOIS_PAY_HML_MODE": "strict",
            "APOIS_PAY_STORAGE": "sqlite",
            "APOIS_PAY_DB": str(DB),
            "PORT": "3215",
            "APOIS_PAY_SIMULATOR_WORKER": "false",
            PREFIX + "WEBHOOK_ENABLED": "false",
            PREFIX + "WEBHOOK_CONFIRM": "false",
            PREFIX + "WEBHOOK_SECRET": "",
            PREFIX + "APPLICATION_ID": "",
            PREFIX + "SELLER_ID": "",
        }.items():
            require(values.get(key) == expected, "ENV_PRECONDITION_" + key)
        app, seller, _ = verified_scope()
        print("PAY83_PRIVATE_SCOPE_OK", flush=True)
        before = inbox_counts()
        print("PAY83_INBOX_RESOURCES_BEFORE=" + str(before[0]), flush=True)
        print("PAY83_INBOX_DELIVERIES_BEFORE=" + str(before[1]), flush=True)
        warnings.simplefilter("error", getpass.GetPassWarning)
        secret = getpass.getpass("Segredo de Webhooks TEST do Mercado Pago (entrada oculta): ")
        require(re.fullmatch(r"[A-Za-z0-9_-]{32,512}", secret), "WEBHOOK_SECRET_FORMAT")
        require(secret not in original.decode("utf-8"), "WEBHOOK_SECRET_NOT_EXCLUSIVE")
        for suffix, value in {
            "WEBHOOK_ENABLED": "true", "WEBHOOK_CONFIRM": "true",
            "WEBHOOK_SECRET": secret, "APPLICATION_ID": app, "SELLER_ID": seller
        }.items():
            key = PREFIX + suffix
            lines[positions[key]] = key + "=" + value + "\n"
        updated = "".join(lines).encode("utf-8")
        require(private_read(ENV, {0}, 65536) == original, "ENV_CHANGED_DURING_PREFLIGHT")
        changed = False
        try:
            # A crash-safe, root-only rollback copy; refuse overwriting another backup.
            backup = ENV.with_name("apois-pay.env.pre-mp-test")
            fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(original)
                f.flush()
                os.fsync(f.fileno())
            changed = True
            atomic_env(updated)
            run("systemctl", "restart", SERVICE)
            wait_health()
            require(curl_code(local + probe, True) == "401", "LOCAL_UNSIGNED_PROBE_NOT_REJECTED")
            require(curl_code(public + probe, True) == "401", "HTTPS_UNSIGNED_PROBE_NOT_REJECTED")
            require(curl_code(public + "/admin") == "404", "ADMIN_NOT_BLOCKED_AFTER")
            print("PAY83_UNSIGNED_REJECTED_LOCAL_AND_HTTPS")
            print("PAY83_ADMIN_BLOCKED")
            print("PAY83_WEBHOOK_TEST_ENABLED")
            print("PAY83_AWAIT_PROVIDER_CALLBACK")
        except BaseException:
            if changed:
                try:
                    require(private_read(ENV, {0}, 65536) in (original, updated), "ENV_CHANGED_DURING_ROLLBACK")
                    atomic_env(original)
                    run("systemctl", "restart", SERVICE)
                    wait_health()
                    print("PAY83_ROLLBACK_OK")
                except BaseException:
                    print("PAY83_ROLLBACK_NEEDS_OPERATOR")
            raise

if __name__ == "__main__":
    try:
        main()
    except Blocked as e:
        print("PAY83_BLOCKED:" + str(e))
        raise SystemExit(1)
    except BaseException:
        # Never print raw exceptions: file/config errors can contain private data.
        print("PAY83_BLOCKED:LOCAL_OPERATION_FAILED")
        raise SystemExit(1)
