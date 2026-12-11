"""Offline HML QR rendering and independent image decode; no banking or app integration."""
import re
import binascii
from io import BytesIO


def check(condition, message):
    if not condition:
        raise ValueError(message)


def fields(value, tags):
    result = {}
    for tag in tags:
        check(re.fullmatch(r"[0-9]{4}", value[:4]) and value[:2] == tag, "Invalid TLV tag")
        length = int(value[2:4])
        check(0 < length <= len(value) - 4, "Invalid TLV length")
        result[tag], value = value[4:4+length], value[4+length:]
    check(not value, "Unexpected TLV data")
    return result


def validate(pix):
    check(isinstance(pix, dict) and pix.get('environment') == 'HML_NON_PAYABLE' and
          pix.get('payable') is False and pix.get('bankVerified') is False and
          pix.get('custody') is False and type(pix.get('commissionCents')) is int and
          pix['commissionCents'] == 0 and pix.get('qrType') == 'STATIC', 'HML only')
    code = pix.get('brCode')
    check(isinstance(code, str) and 0 < len(code) <= 512 and re.fullmatch(r'[ -~]+', code), 'Invalid code')
    check(pix.get('pixCopyPaste') == code, 'Copy/paste mismatch')
    root = fields(code, ['00','26','52','53','54','58','59','60','62','63'])
    check([root[x] for x in ['00','52','53','58']] == ['01','0000','986','BR'], 'Invalid profile')
    check(root['63'] == f'{binascii.crc_hqx(code[:-4].encode("ascii"), 0xffff):04X}', 'Invalid CRC')
    account = fields(root['26'], ['00','01'])
    check(account['00'] == 'br.gov.bcb.pix' and re.fullmatch(r'[a-z0-9._-]{1,35}@example\.invalid', account['01']), 'Synthetic key required')
    txid = fields(root['62'], ['05'])['05']
    check(re.fullmatch(r'[A-Z0-9]{25}', txid) and txid == pix.get('txid'), 'TXID mismatch')
    check(re.fullmatch(r'(?:0|[1-9][0-9]{0,4})\.[0-9]{2}', root['54']), 'Invalid amount')
    cents = int(root['54'].replace('.', ''))
    check(type(pix.get('amountCents')) is int and 0 < cents <= 1000000 and cents == pix['amountCents'], 'Amount mismatch')
    check(re.fullmatch(r'[A-Z0-9 .-]{1,25}', root['59']) and root['59'] == pix.get('payeeDisplayName') and
          re.fullmatch(r'[A-Z0-9 .-]{1,15}', root['60']), 'Invalid payee display')
    return code


def render(pix):
    import qrcode
    code = validate(pix)
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=4)
    qr.add_data(code, optimize=0)
    qr.make(fit=True)
    output = BytesIO()
    qr.make_image(fill_color='black', back_color='white').save(output, format='PNG')
    return output.getvalue()


def decode(png):
    import cv2
    import numpy as np
    check(isinstance(png, bytes) and 0 < len(png) <= 2000000, 'Invalid HML PNG')
    image = cv2.imdecode(np.frombuffer(png, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    check(image is not None, 'Invalid PNG image')
    value, points, _ = cv2.QRCodeDetector().detectAndDecode(image)
    check(points is not None and bool(value), 'QR unreadable')
    return value


def prove(pix):
    png = render(pix)
    check(decode(png) == validate(pix), 'Decoded QR differs from Pix snapshot')
    return png
