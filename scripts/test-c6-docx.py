"""Tests of Word XML result locator; synthetic structure, no official results."""
import importlib.util, unittest
from pathlib import Path
from xml.etree import ElementTree as ET
spec=importlib.util.spec_from_file_location("c6_docx",Path(__file__).with_name("c6-docx.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
def make_table(code,extra=False):
    p=lambda s: "<w:tc><w:p><w:r><w:t>"+s+"</w:t></w:r></w:p></w:tc>"
    row=lambda *cells:"<w:tr>"+"".join(cells)+"</w:tr>"
    # Splitting a code across Word runs must not introduce spaces.
    heading=p("TESTE: "+code[:-1]+"</w:t></w:r><w:r><w:t>"+code[-1])
    return "<w:tbl>"+row(heading)+(row(p("/pix/rec")) if extra else "")+row(p("Status Code - Retornado"),p("Response Body - Retornado"))+row(p(""),p(""))+"</w:tbl>"
class MapTest(unittest.TestCase):
    def test_split_runs_and_additional_row(self):
        root=ET.fromstring('<w:document xmlns:w="'+m.NS["w"]+'">'+make_table("AT_01")+make_table("PA_01_01",True)+'</w:document>')
        cells=m.map_result_cells(root)
        self.assertEqual(cells["AT_01"]["rowIndex"],2)
        self.assertEqual(cells["PA_01_01"]["rowIndex"],3)
    def test_duplicate_fails(self):
        root=ET.fromstring('<w:document xmlns:w="'+m.NS["w"]+'">'+make_table("AT_01")*2+'</w:document>')
        with self.assertRaises(ValueError):m.map_result_cells(root)
    def test_evidence_gate(self):
        b={"access_token":"[REDACTED]","expires_in":300,"token_type":"Bearer","scope":["pix.read","webhook.read"],"unknownScopeCount":0,"otherFields":"[REDACTED]"}
        e={"mode":"sandbox_authenticated_attempt","case":"AT_01","documentSha256":m.SHA,"networkAttempted":True,"bankAuthenticated":True,"status":"response_validated","httpStatus":200,"responseBody":b}
        self.assertEqual(m.validate_at01(e)["scope"],"pix.read webhook.read")
        for invalid in [dict(e,mode="simulated"),dict(e,bankAuthenticated=False),dict(e,httpStatus=401),dict(e,responseBody=dict(b,access_token="token")),dict(e,responseBody=dict(b,scope=["secret-value"]))]:
            with self.assertRaises(ValueError):m.validate_at01(invalid)
if __name__=="__main__": unittest.main()
