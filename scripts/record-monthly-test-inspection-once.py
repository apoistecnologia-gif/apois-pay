#!/usr/bin/env python3
"""PAY126: independent TEST inspection record, not a settlement or access journal."""
import datetime
import getpass
import hashlib
import json
import os
import pathlib
import re
import sqlite3
import stat
import subprocess
import sys
import tempfile
import warnings
import types

SOURCE_BLOB = "016c43b7fede48fd65cf0c7512abf8e41c133a90"
AUTHORIZATION = "owner-pay126-single-get-test-20261210"
STATE_NAME = "inspection-pay126"
FALSE_FLAGS = {"settled": False, "accessGranted": False,
               "bankAuthenticated": False, "productionEnabled": False,
               "renewalApplied": False, "orderCreated": False}

class Blocked(Exception):
    pass

def require(ok, reason):
    if not ok:
        raise Blocked(reason)

def helper():
    p = pathlib.Path(__file__).resolve().with_name("read-monthly-pix-test-once.py")
    with p.open("rb") as stream:
        data = stream.read(65537)
    require(len(data) <= 65536 and
            hashlib.sha1(("blob %d\0" % len(data)).encode() + data).hexdigest() == SOURCE_BLOB,
            "PINNED_READER_MISMATCH")
    mod = types.ModuleType("pay126_pinned_reader")
    exec(compile(data, str(p), "exec"), mod.__dict__)
    return mod

def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds")

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")

def fingerprint(value):
    return hashlib.sha256(canonical(value)).hexdigest()

def private_dir(path):
    st = path.lstat()
    require(stat.S_ISDIR(st.st_mode) and stat.S_IMODE(st.st_mode) == 0o700
            and st.st_uid == os.geteuid(), "PRIVATE_DIRECTORY_REQUIRED")

def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def save_once(path, value):
    payload = canonical(value) + b"\n"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(payload)
        stream.flush()
        os.fsync(stream.fileno())
    sync_dir(path.parent)

def reserve_once(root, scope):
    private_dir(root)
    path = root / STATE_NAME
    # mkdir is exclusive across concurrent invocations. A crash consumes
    # permission conservatively; never remove this directory to retry.
    try:
        path.mkdir(mode=0o700)
    except FileExistsError:
        raise Blocked("ONE_SHOT_ALREADY_RESERVED_NO_RETRY")
    sync_dir(root)
    private_dir(path)
    attempt = {"mode": "hml_inspection_only", "authorization": AUTHORIZATION,
               "reservedAt": utc_now(), "scopeDigest": fingerprint(scope),
               "requestLimit": 1, "retryAllowed": False, **FALSE_FLAGS}
    save_once(path / "attempt.json", attempt)
    return path, attempt

def result_of(reader, status, obj, receipt, attempt, inbox):
    a = reader.assess(obj if status == 200 else None, receipt)
    scope_matches = a["RESPONSE_SCOPE_MATCHES"] is True
    paid = (scope_matches and a["ASSESSMENT"] == "credited_shape_only"
            and a["PAID_AMOUNTS_EXPLICIT_MATCH"] is True)
    explicit_test = scope_matches and a["LIVE_MODE_FALSE"] is True
    assessment = a["ASSESSMENT"] if scope_matches else "manual_review"
    try:
        response_digest = fingerprint(obj) if type(obj) is dict else None
    except (ValueError, TypeError, UnicodeError):
        response_digest = None
        scope_matches = paid = explicit_test = False
        assessment = "manual_review"
    return {"mode": "hml_inspection_only", "authorization": AUTHORIZATION,
            "attemptDigest": fingerprint(attempt), "scopeDigest": attempt["scopeDigest"],
            "observedAt": utc_now(), "httpStatus": status, "requestAttempted": True,
            "responseScopeMatches": scope_matches, "assessment": assessment,
            "paidAmountsExplicitMatch": paid, "liveModeFalseExplicit": explicit_test,
            "parsedResponseDigest": response_digest,
            "webhookDeliveriesBeforeRead": inbox["NOTIFICACOES_MENSALIDADE_9990"],
            "classification": "credited_test_shape_recorded" if paid and explicit_test else "inspection_only",
            "retryAllowed": False, **FALSE_FLAGS}

def inspect_once(reader):
    require(os.geteuid() == 0, "ROOT_REQUIRED")
    require(subprocess.check_output(["hostname", "-s"], text=True).strip()
            == "apois-cartografia-hml", "UNEXPECTED_HOST")
    root = reader.ROOT
    private_dir(root)
    require(not os.path.lexists(root / STATE_NAME), "ONE_SHOT_ALREADY_RESERVED_NO_RETRY")
    previous = reader.verified_scope()
    monthly = reader.monthly_scope(previous)
    receipt = json.loads(reader.private_read(root / "receipt.json", {0}, 16384))
    require((receipt["applicationId"], receipt["sellerId"], receipt["orderId"]) == monthly,
            "RECEIPT_SCOPE_CHANGED")
    with sqlite3.connect(reader.DB.as_uri() + "?mode=ro", uri=True, timeout=5) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        inbox = reader.inspect(db, previous, monthly)
    require(inbox["RECURSO_MENSALIDADE_9990"] is True and
            inbox["NOTIFICACOES_MENSALIDADE_9990"] > 0 and
            inbox["CONSULTAS_MENSALIDADE_9990"] == 0 and
            inbox["RESULTADOS_MENSALIDADE_9990"] == 0, "UNEXPECTED_INBOX_STATE")
    require(sys.stdin.isatty(), "PRIVATE_TERMINAL_REQUIRED")
    require(input("Digite TESTE para confirmar a origem da credencial: ").strip() == "TESTE",
            "TEST_ORIGIN_NOT_CONFIRMED")
    warnings.simplefilter("error", getpass.GetPassWarning)
    token = getpass.getpass("Access Token de TESTE (entrada oculta): ")
    require(re.fullmatch(r"[!-~]{16,512}", token), "TOKEN_FORMAT")
    # Revalidate custody after interactive input, before consuming the one-shot.
    require(reader.verified_scope() == previous and reader.monthly_scope(previous) == monthly
            and json.loads(reader.private_read(root / "receipt.json", {0}, 16384)) == receipt,
            "PRIVATE_SCOPE_CHANGED")
    scope = {"applicationId": monthly[0], "sellerId": monthly[1],
             "orderId": monthly[2], "paymentId": receipt["paymentId"],
             "reference": receipt["reference"], "receiptDigest": fingerprint(receipt),
             "amountCents": 9990, "period": "2026-12"}
    path, attempt = reserve_once(root, scope)
    print("PAY126_ATTEMPT_RESERVED_NO_RETRY", flush=True)
    # Exactly one GET, using the previously reviewed pinned reader.
    status, obj = reader.read_order(monthly[2], token)
    token = None
    result = result_of(reader, status, obj, receipt, attempt, inbox)
    save_once(path / "result.json", result)
    require(json.loads(reader.private_read(path / "result.json", {0}, 16384)) == result,
            "RESULT_READBACK_FAILED")
    for key in ("httpStatus", "responseScopeMatches", "assessment",
                "paidAmountsExplicitMatch", "liveModeFalseExplicit", "classification"):
        print(key + "=" + json.dumps(result[key]))
    print("PAY126_INSPECTION_PERSISTED_NO_SETTLEMENT_NO_ACCESS")
    print("PAY126_NO_RETRY")

def self_test(reader):
    reader.self_test()
    reader.test_assessment()
    receipt = {"applicationId": "123", "sellerId": "456",
               "reference": "hml-mp-example", "orderId": "ORDNEW", "paymentId": "PAYNEW"}
    sample = {"id": "ORDNEW", "external_reference": receipt["reference"],
              "type": "online", "processing_mode": "automatic", "country_code": "BRA",
              "total_amount": "99.90", "total_paid_amount": "99.90", "user_id": "456",
              "integration_data": {"application_id": "123"}, "live_mode": False,
              "status": "processed", "status_detail": "accredited",
              "transactions": {"payments": [{"id": "PAYNEW", "amount": "99.90",
                "paid_amount": "99.90", "status": "processed", "status_detail": "accredited",
                "payment_method": {"id": "pix", "type": "bank_transfer", "qr_code": "PRIVATE_FIXTURE"}}]}}
    with tempfile.TemporaryDirectory() as name:
        root = pathlib.Path(name)
        path, attempt = reserve_once(root, receipt)
        try:
            reserve_once(root, receipt)
            raise AssertionError("duplicate reservation allowed")
        except Blocked:
            pass
        inbox = {"NOTIFICACOES_MENSALIDADE_9990": 2}
        result = result_of(reader, 200, sample, receipt, attempt, inbox)
        assert result["classification"] == "credited_test_shape_recorded"
        assert all(result[k] is False for k in FALSE_FLAGS)
        assert "PRIVATE_FIXTURE" not in canonical(result).decode()
        assert result["attemptDigest"] == fingerprint(attempt)
        save_once(path / "result.json", result)
        try:
            save_once(path / "result.json", {})
            raise AssertionError("overwrite allowed")
        except FileExistsError:
            pass
        assert json.loads((path / "result.json").read_bytes()) == result
        assert stat.S_IMODE((path / "result.json").stat().st_mode) == 0o600
        for status, obj in [(500, None), (200, {**sample, "live_mode": True}),
                            (200, {k:v for k,v in sample.items() if k != "live_mode"}),
                            (200, {k:v for k,v in sample.items() if k != "total_paid_amount"})]:
            candidate = result_of(reader, status, obj, receipt, attempt, inbox)
            assert candidate["classification"] == "inspection_only"
            assert all(candidate[k] is False for k in FALSE_FLAGS)
    print("PAY126_OFFLINE_SELF_TEST_OK")

if __name__ == "__main__":
    try:
        mod = helper()
        if sys.argv[1:] == ["--self-test"]:
            self_test(mod)
        elif sys.argv[1:] == ["--inspect-existing-test-once"]:
            self_test(mod)
            inspect_once(mod)
        else:
            raise Blocked("EXPLICIT_MODE_REQUIRED")
    except Blocked as e:
        print("PAY126_BLOCKED:" + str(e))
        raise SystemExit(1)
    except Exception:
        print("PAY126_BLOCKED:INSPECTION_OR_PERSISTENCE_FAILED_NO_RETRY_IF_RESERVED")
        raise SystemExit(1)
