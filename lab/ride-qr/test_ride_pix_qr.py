import unittest
import binascii
from ride_pix_qr import prove, validate, decode


def fixture(amount=2500, key='driver@example.invalid', name='MOTORISTA HML', city='BRASILIA'):
    def tlv(tag, value):
        return f'{tag}{len(value):02d}{value}'
    txid = 'APOIS12345678901234567890'
    account = tlv('00', 'br.gov.bcb.pix') + tlv('01', key)
    code = ''.join(tlv(k, v) for k, v in [('00','01'),('26',account),('52','0000'),('53','986'),
        ('54',f'{amount//100}.{amount%100:02d}'),('58','BR'),('59',name),('60',city),('62',tlv('05',txid))]) + '6304'
    code += f'{binascii.crc_hqx(code.encode("ascii"), 0xffff):04X}'
    return dict(environment='HML_NON_PAYABLE', payable=False, bankVerified=False, custody=False,
                commissionCents=0, qrType='STATIC', brCode=code, pixCopyPaste=code, txid=txid,
                amountCents=amount, payeeDisplayName=name)


class QRTest(unittest.TestCase):
    def test_roundtrip(self):
        for amount, key, name, city in [(1,'a@example.invalid','M','R'),(2500,'driver@example.invalid','MOTORISTA HML','BRASILIA'),
                (1000000,'a'*35+'@example.invalid','M'*25,'C'*15)]:
            with self.subTest(amount=amount):
                pix=fixture(amount,key,name,city)
                self.assertEqual(decode(prove(pix)), pix['brCode'])

    def test_reject_mismatches(self):
        pix=fixture()
        for patch in [dict(payable=True),dict(bankVerified=True),dict(custody=True),dict(commissionCents=1),
                      dict(amountCents=2501),dict(pixCopyPaste='different'),dict(txid='X'*25),
                      dict(payeeDisplayName='OTHER'),dict(brCode=pix['brCode'][:-1]+'Z')]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                prove({**pix, **patch})
        with self.assertRaises(ValueError):
            validate(fixture(key='real@example.com'))

    def test_corrupt_image(self):
        with self.assertRaises(ValueError):
            decode(b'not a png')


if __name__ == '__main__':
    unittest.main()
