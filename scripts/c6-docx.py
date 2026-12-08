"""Map official result cells, or fill AT_01 only from reviewed sanitized bank evidence."""
import argparse, hashlib, json, re, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET
from xml.dom import minidom
SHA = "6d55d4c115021ea352cb78b703e25bd16a7a811758050c00cf1514a1bb6637a8"
NS = {"w":"http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
def text(node):
    return "".join(t.text or "" for t in node.findall(".//w:t", NS))
def map_result_cells(root):
    result={}
    for index,table in enumerate(root.findall(".//w:tbl",NS)):
        rows=table.findall("w:tr",NS)
        if len(rows)<3: continue
        heading=text(rows[0])
        m=re.search(r"TESTE:\s*([A-Z]+_\d+(?:_\d+)?)",heading)
        if not m: continue
        for label_index,row in enumerate(rows[1:-1],1):
            labels=text(row).lower()
            if "status code" not in labels or "retornado" not in labels or "response body" not in labels: continue
            cells=rows[label_index+1].findall("w:tc",NS)
            if len(cells)!=2 or any(text(c).strip() for c in cells):
                raise ValueError("Tabela de resultado inesperada")
            code=m.group(1)
            if code in result: raise ValueError("Código duplicado")
            result[code]={"tableIndex":index,"rowIndex":label_index+1,"statusCell":0,"bodyCell":1}
    return result

def map_template(path):
    if hashlib.sha256(Path(path).read_bytes()).hexdigest() != SHA:
        raise ValueError("Template diferente do original v3.0 revisado")
    with zipfile.ZipFile(path) as z:
        root=ET.fromstring(z.read("word/document.xml"))
    result=map_result_cells(root)
    if len(result)!=63: raise ValueError("Mapeamento incompleto")
    return result

# Only reviewed authenticated AT_01 evidence. Unknown strings are never copied.
SCOPES = set("""
schedulepayments.read schedulepayments.write checkout.read checkout.write checkout.capture checkout.cancel
statement.read pix.read pix.write payloadlocation.read payloadlocation.write lotecobv.read lotecobv.write
cob.read cob.write cobv.read cobv.write receivable.read rec.read rec.write solicrec.read solicrec.write
cobr.read cobr.write recpayload.read recpayload.write payloadlocationrec.read payloadlocationrec.write
v2.bankslip.read v2.bankslip.write v2.bankslip.pix.write bankslip.read bankslip.write webhook.read webhook.write
""".split())

def validate_at01(e):
    if not isinstance(e,dict) or e.get("mode")!="sandbox_authenticated_attempt" or e.get("case")!="AT_01" or e.get("documentSha256")!=SHA or e.get("networkAttempted") is not True or e.get("bankAuthenticated") is not True or e.get("status")!="response_validated" or e.get("httpStatus")!=200:
        raise ValueError("Evidência autenticada AT_01 obrigatória")
    b=e.get("responseBody")
    keys={"access_token","expires_in","token_type","scope","unknownScopeCount","otherFields"}
    if not isinstance(b,dict) or set(b)!=keys or b["access_token"]!="[REDACTED]" or b["token_type"]!="Bearer" or b["otherFields"]!="[REDACTED]":
        raise ValueError("Corpo não sanitizado")
    if type(b["expires_in"]) is not int or not 0<b["expires_in"]<=86400 or type(b["unknownScopeCount"]) is not int or not 0<=b["unknownScopeCount"]<=256 or not isinstance(b["scope"],list) or len(b["scope"])>len(SCOPES) or any(not isinstance(s,str) or s not in SCOPES for s in b["scope"]) or len(set(b["scope"]))!=len(b["scope"]):
        raise ValueError("Campos AT_01 inválidos")
    return {"access_token":"[REDACTED]","expires_in":b["expires_in"],"token_type":"Bearer","scope":" ".join(b["scope"]),"unknownScopeCount":b["unknownScopeCount"],"otherFields":"[REDACTED]"}

def fill_at01(template, evidence, output):
    # Caller must independently review the original private Actions run; JSON alone is not proof of provenance.
    loc=map_template(template)["AT_01"]
    body=validate_at01(evidence)
    template,output=Path(template),Path(output)
    if output.resolve()==template.resolve() or output.exists() or output.suffix.lower()!=".docx":
        raise ValueError("Saída DOCX nova e separada obrigatória")
    def direct(node,tag):
        return [x for x in node.childNodes if x.nodeType==x.ELEMENT_NODE and x.namespaceURI==NS["w"] and x.localName==tag]
    with zipfile.ZipFile(template) as src:
        doc=minidom.parseString(src.read("word/document.xml"))
        table=doc.getElementsByTagNameNS(NS["w"],"tbl")[loc["tableIndex"]]
        row=direct(table,"tr")[loc["rowIndex"]]
        cells=direct(row,"tc")
        for i,value in [(0,"200"),(1,json.dumps(body,ensure_ascii=False))]:
            cell=cells[i]
            ps=direct(cell,"p")
            if not ps: raise ValueError("Célula sem parágrafo")
            p=ps[0]
            # Empty legacy FORMTEXT placeholders are not plain runs. Replace only
            # the contents of the two verified result paragraphs, retaining cell/table properties.
            for child in list(p.childNodes):
                if child.nodeType!=child.ELEMENT_NODE or child.namespaceURI!=NS["w"] or child.localName!="pPr":
                    p.removeChild(child)
            pp=direct(p,"pPr")
            if pp:
                spacing=direct(pp[0],"spacing")
                if spacing:
                    for k,v in [("line","240"),("lineRule","auto"),("after","0")]:
                        spacing[0].setAttributeNS(NS["w"],"w:"+k,v)
            r=doc.createElementNS(NS["w"],"w:r")
            rp=doc.createElementNS(NS["w"],"w:rPr")
            fonts=doc.createElementNS(NS["w"],"w:rFonts")
            for k in ("ascii","hAnsi"):fonts.setAttributeNS(NS["w"],"w:"+k,"Arial")
            rp.appendChild(fonts)
            sz=doc.createElementNS(NS["w"],"w:sz")
            sz.setAttributeNS(NS["w"],"w:val","16" if i else "24")
            rp.appendChild(sz)
            r.appendChild(rp)
            t=doc.createElementNS(NS["w"],"w:t")
            t.appendChild(doc.createTextNode(value))
            r.appendChild(t)
            p.appendChild(r)
        with zipfile.ZipFile(output,"x") as dst:
            for item in src.infolist():
                dst.writestr(item,doc.toxml(encoding="utf-8") if item.filename=="word/document.xml" else src.read(item.filename))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("template")
    modes=p.add_mutually_exclusive_group(required=True)
    modes.add_argument("--map",action="store_true")
    modes.add_argument("--fill-at01",metavar="EVIDENCE_JSON")
    p.add_argument("--output")
    p.add_argument("--reviewed-authenticated-evidence",action="store_true")
    args=p.parse_args()
    if args.map:
        print(json.dumps({"documentSha256":SHA,"mode":"mapping_only","cells":map_template(args.template),"note":"Sem preenchimento."},ensure_ascii=False,indent=2))
    else:
        if not args.output or not args.reviewed_authenticated_evidence:p.error("Revise evidência autenticada e informe nova saída")
        try:
            fill_at01(args.template,json.loads(Path(args.fill_at01).read_text(encoding="utf-8")),args.output)
        except (ValueError,OSError,KeyError,IndexError):
            p.exit(1,"Preenchimento bloqueado; detalhes suprimidos.\n")
        print("AT_01 preenchido com evidência sanitizada; revisão do DOCX obrigatória.")
