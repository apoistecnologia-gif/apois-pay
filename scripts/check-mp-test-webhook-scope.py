#!/usr/bin/env python3
"""Read-only comparison of the quarantined TEST delivery with the verified fixture."""
import hashlib
import json
import os
import pathlib
import pwd
import re
import sqlite3
import stat
import subprocess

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


def inspect(conn, scope):
    app, seller, order = scope
    expected = hashlib.sha256(json.dumps(
        ["apois-pay", "mp-orders-hml-resource-v1", app, seller, order],
        separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
    count = lambda sql, args=(): conn.execute(sql, args).fetchone()[0]
    resources = count("SELECT COUNT(*) FROM mp_hml_webhook_resources")
    deliveries = count("SELECT COUNT(*) FROM mp_hml_webhook_deliveries")
    matching = count("SELECT COUNT(*) FROM mp_hml_webhook_resources WHERE resource_key=? AND order_id=?", (expected, order))
    matching_deliveries = count("SELECT COUNT(*) FROM mp_hml_webhook_deliveries d JOIN mp_hml_webhook_resources r USING(resource_key) WHERE r.resource_key=? AND r.order_id=?", (expected, order))
    return {
        "RECURSOS": resources,
        "NOTIFICACOES": deliveries,
        "ORDEM_PIX_50_CORRESPONDE": matching == 1,
        "NOTIFICACOES_DA_ORDEM_PIX_50": matching_deliveries,
        "NOTIFICACOES_DE_OUTRO_RECURSO": deliveries - matching_deliveries,
        "CONSULTAS": count("SELECT COUNT(*) FROM mp_hml_lookup_claims"),
        "RESULTADOS": count("SELECT COUNT(*) FROM mp_hml_lookup_results"),
    }

def self_test():
    with sqlite3.connect(":memory:") as db:
        db.executescript("""
        CREATE TABLE mp_hml_webhook_resources(resource_key TEXT PRIMARY KEY, order_id TEXT);
        CREATE TABLE mp_hml_webhook_deliveries(resource_key TEXT);
        CREATE TABLE mp_hml_lookup_claims(x TEXT);
        CREATE TABLE mp_hml_lookup_results(x TEXT);
        """)
        scope = ("123", "456", "ORDHMLTEST")
        key = hashlib.sha256(b'["apois-pay","mp-orders-hml-resource-v1","123","456","ORDHMLTEST"]').hexdigest()
        db.execute("INSERT INTO mp_hml_webhook_resources VALUES (?,?)", ("a"*64, "ORDOTHERSAMPLE"))
        db.execute("INSERT INTO mp_hml_webhook_deliveries VALUES (?)", ("a"*64,))
        a = inspect(db, scope)
        assert a["ORDEM_PIX_50_CORRESPONDE"] is False and a["NOTIFICACOES_DE_OUTRO_RECURSO"] == 1
        db.execute("INSERT INTO mp_hml_webhook_resources VALUES (?,?)", (key, scope[2]))
        db.execute("INSERT INTO mp_hml_webhook_deliveries VALUES (?)", (key,))
        b = inspect(db, scope)
        assert b["ORDEM_PIX_50_CORRESPONDE"] is True and b["NOTIFICACOES_DA_ORDEM_PIX_50"] == 1
        assert b["NOTIFICACOES_DE_OUTRO_RECURSO"] == 1 and b["CONSULTAS"] == b["RESULTADOS"] == 0
    print("PAY88_SELF_TEST_OK")

def main():
    self_test()
    require(os.geteuid() == 0, "ROOT_REQUIRED")
    require(subprocess.check_output(["hostname", "-s"], text=True).strip() == "apois-cartografia-hml", "UNEXPECTED_HOST")
    scope = verified_scope()
    with sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True, timeout=5) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        results = inspect(db, scope)
    for k, v in results.items():
        print(k + "=" + (str(v).lower() if isinstance(v, bool) else str(v)))
    print("PAY88_VINCULO_VERIFICADO")

if __name__ == "__main__":
    try:
        main()
    except Blocked as e:
        print("PAY88_BLOCKED:" + str(e))
        raise SystemExit(1)
    except Exception:
        print("PAY88_BLOCKED:READ_ONLY_VERIFICATION_FAILED")
        raise SystemExit(1)
