"""Map official result cells without altering the supplied DOCX. No mock evidence insertion."""
import argparse, hashlib, json, re, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET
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
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("template")
    p.add_argument("--map",action="store_true",required=True)
    args=p.parse_args()
    print(json.dumps({"documentSha256":SHA,"mode":"mapping_only","cells":map_template(args.template),"note":"Sem preenchimento. Evidência bancária autenticada e revisão humana ainda necessárias."},ensure_ascii=False,indent=2))
