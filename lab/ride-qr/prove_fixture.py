"""Read an internal, synthetic Node fixture from stdin and prove the PNG roundtrip."""
import json
import sys
from ride_pix_qr import prove, decode

pix=json.load(sys.stdin)
png=prove(pix)
assert decode(png)==pix['pixCopyPaste']
print('RIDE_PIX_QR_HML_ROUNDTRIP_OK')
