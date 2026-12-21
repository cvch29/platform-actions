#!/usr/bin/env python3
"""Reporte interactivo de cobertura JaCoCo (un solo HTML, sin dependencias externas).

Uso: jacoco_report.py <salida.html> <summary.md> <reporte.xml>...

Lee uno o más XML de JaCoCo (uno por módulo / variante), arma un HTML autocontenido con selector de
módulo ("Proyecto" = suma de todos), tarjetas de totales, tabla de paquetes → archivos con búsqueda y
orden, las líneas sin cubrir de cada archivo con su código, y un resumen en markdown para GITHUB_STEP_SUMMARY. Los datos se insertan como JSON escapado y la
página los pinta con textContent (nada del XML se interpreta como HTML).
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

TYPES = ("INSTRUCTION", "BRANCH", "LINE", "COMPLEXITY", "METHOD", "CLASS")


def counters(el):
    out = {}
    for c in el.findall("counter"):
        t = c.get("type")
        if t in TYPES:
            out[t] = [int(c.get("missed", "0")), int(c.get("covered", "0"))]
    return out


def add(a, b):
    for t, (m, c) in b.items():
        cur = a.setdefault(t, [0, 0])
        cur[0] += m
        cur[1] += c


def module_of(path):
    """app/build/reports/coverage/test/debug/report.xml → (app, test/debug)."""
    p = path[2:] if path.startswith("./") else path
    for marker in ("/build/reports/", "/target/site/"):
        if marker in "/" + p:
            head, _, tail = ("/" + p).partition(marker)
            mod = head.strip("/") or "(raíz)"
            variant = os.path.dirname(tail).replace("coverage/", "").replace("jacoco/", "") or "jacoco"
            return mod, variant
    return os.path.dirname(p) or "(raíz)", "jacoco"


SOURCES = (".java", ".kt", ".groovy", ".scala")
SKIP = {"build", "target", "node_modules", ".git", ".gradle"}
CONTEXT = 3
MAX_CODE_LINES = 60000


def index_sources():
    out = {}
    for base, dirs, names in os.walk("."):
        dirs[:] = [x for x in dirs if x not in SKIP]
        for n in names:
            if n.endswith(SOURCES):
                out.setdefault(n, []).append(os.path.join(base, n)[2:])
    return out


def source_of(index, module, package, name):
    found = index.get(name, [])
    prefix = "" if module == "(raíz)" else module + "/"
    same = [p for p in found if p.startswith(prefix)] or found
    exact = [p for p in same if os.path.dirname(p).endswith(package)]
    if exact:
        return exact[0] if len(exact) == 1 or prefix else None
    for p in same:
        with open(p, encoding="utf-8", errors="replace") as f:
            if re.search(r"^\s*package\s+" + re.escape(package.replace("/", ".")) + r"\s*;?\s*$", f.read(), re.M):
                return p
    return None


def uncovered(sf):
    out = {}
    for ln in sf.findall("line"):
        n, mi, ci, mb, cb = (int(ln.get(k, "0")) for k in ("nr", "mi", "ci", "mb", "cb"))
        out[n] = ["u" if ci == 0 and mi else "p" if mi or mb else "c", cb, mb + cb]
    return out


def snippet(path, marks, budget):
    wanted = {n + d for n, m in marks.items() if m[0] != "c" for d in range(-CONTEXT, CONTEXT + 1)}
    if not path or budget[0] < len(wanted):
        return None
    with open(path, encoding="utf-8", errors="replace") as f:
        text = f.read().split("\n")
    out = [[n, *marks.get(n, ["", 0, 0]), text[n - 1].rstrip("\r")] for n in sorted(wanted) if 1 <= n <= len(text)]
    budget[0] -= len(out)
    return out


def parse(path, index, budget):
    root = ET.parse(path).getroot()
    mod, variant = module_of(path)
    pkgs = []
    for pkg in root.findall("package"):
        files = []
        for sf in pkg.findall("sourcefile"):
            item = {"n": sf.get("name", "?"), "c": counters(sf)}
            marks = uncovered(sf)
            item["u"] = [n for n, m in marks.items() if m[0] == "u"]
            item["p"] = [n for n, m in marks.items() if m[0] == "p"]
            if item["u"] or item["p"]:
                item["s"] = source_of(index, mod, pkg.get("name") or "", item["n"])
                item["k"] = snippet(item["s"], marks, budget)
            files.append(item)
        pkgs.append({"n": (pkg.get("name") or "(default)").replace("/", "."), "c": counters(pkg), "f": files})
    return {"module": mod, "variant": variant, "path": path, "total": counters(root), "packages": pkgs}


def pct(c, t):
    m, cov = c.get(t, [0, 0])
    return None if m + cov == 0 else round(100.0 * cov / (m + cov), 1)


def fmt(v):
    return "—" if v is None else f"{v:.1f}%"


PAGE = """<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cobertura JaCoCo · __TITLE__</title>
<style>
:root{--ok:#1a7f37;--warn:#9a6700;--bad:#cf222e;--muted:#59636e;--line:#d1d9e0;--bg:#f6f8fa}
*{box-sizing:border-box}body{font:14px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#1f2328}
header{padding:16px 24px;border-bottom:1px solid var(--line);display:flex;gap:16px;align-items:center;flex-wrap:wrap}
h1{font-size:18px;margin:0 16px 0 0}select,input{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px}
input[type=search]{min-width:260px}main{padding:16px 24px}.cards{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.card{border:1px solid var(--line);border-radius:8px;padding:10px 14px;min-width:150px}.card b{font-size:22px;display:block}
.card span{color:var(--muted);font-size:12px}table{border-collapse:collapse;width:100%}
th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal;word-break:break-all}
th{background:var(--bg);cursor:pointer;user-select:none;position:sticky;top:0}th.s::after{content:" ▾"}th.s.asc::after{content:" ▴"}
tr.pkg{cursor:pointer;font-weight:600}tr.pkg td:first-child::before{content:"▸ ";color:var(--muted)}
tr.pkg.open td:first-child::before{content:"▾ "}tr.file td:first-child{padding-left:28px;font-weight:400}
.bar{display:inline-block;width:90px;height:8px;background:#eee;border-radius:4px;vertical-align:middle;margin-right:6px;overflow:hidden}
.bar i{display:block;height:100%}.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}
.ok i{background:var(--ok)}.warn i{background:var(--warn)}.bad i{background:var(--bad)}
tr.file.has{cursor:pointer}tr.file.has td:first-child::before{content:"▸ ";color:var(--muted)}tr.file.has.open td:first-child::before{content:"▾ "}
tr.lines>td{padding:8px 8px 16px 28px;white-space:normal}.code{font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;border:1px solid var(--line);margin-top:8px}
.code td,.code td:first-child{padding:0 8px;border:0;text-align:left;white-space:pre;tab-size:4;vertical-align:top;word-break:normal}.code td.no{color:var(--muted);text-align:right;width:52px;user-select:none}
.code .u td.src{background:#ffebe9}.code .p td.src{background:#fff8c5}.code .u td.no{box-shadow:inset -4px 0 var(--bad)}.code .p td.no{box-shadow:inset -4px 0 #d4a72c}.code .c td.no{box-shadow:inset -4px 0 #4ac26b}
.code em{color:var(--warn);font-style:normal;font-weight:600;margin-left:16px}.scroll{overflow-x:auto;max-width:calc(100vw - 90px)}
footer{color:var(--muted);font-size:12px;padding:8px 24px 24px}label{color:var(--muted)}
</style></head><body>
<header><h1>Cobertura JaCoCo</h1>
<label>Módulo <select id="mod"></select></label>
<input id="q" type="search" placeholder="Filtrar paquete o archivo…">
<label><input id="low" type="checkbox"> Solo bajo __THRESHOLD__%</label></header>
<main><div class="cards" id="cards"></div>
<table><thead><tr><th data-k="n">Paquete / archivo</th><th data-k="LINE" class="s">Líneas</th><th data-k="BRANCH">Ramas</th>
<th data-k="INSTRUCTION">Instrucciones</th><th data-k="METHOD">Métodos</th><th data-k="ml">Líneas sin cubrir</th></tr></thead>
<tbody id="rows"></tbody></table></main>
<footer id="foot"></footer>
<script id="data" type="application/json">__DATA__</script>
<script>
"use strict";
const D=JSON.parse(document.getElementById("data").textContent), TH=__THRESHOLD__;
const TYPES=["INSTRUCTION","BRANCH","LINE","COMPLEXITY","METHOD","CLASS"];
const LABEL={LINE:"Líneas",BRANCH:"Ramas",INSTRUCTION:"Instrucciones",METHOD:"Métodos",CLASS:"Clases",COMPLEXITY:"Complejidad"};
let sortK="LINE", asc=true, openP=new Set(), openF=new Set();
const pc=(c,t)=>{const v=c[t]||[0,0],n=v[0]+v[1];return n?100*v[1]/n:null};
const cls=v=>v===null?"":v>=TH?"ok":v>=TH*0.75?"warn":"bad";
function addC(a,b){for(const t in b){a[t]=a[t]||[0,0];a[t][0]+=b[t][0];a[t][1]+=b[t][1]}}
function el(tag,attrs,...kids){const e=document.createElement(tag);for(const k in attrs||{})e.setAttribute(k,attrs[k]);
  for(const x of kids)e.append(x instanceof Node?x:document.createTextNode(x));return e}
function cell(c,t){const v=pc(c,t),td=el("td",{class:cls(v)});if(v===null){td.textContent="—";return td}
  const b=el("span",{class:"bar"});b.append(el("i",{style:"width:"+v.toFixed(1)+"%"}));
  td.append(b,v.toFixed(1)+"% ");td.append(el("small",{},"("+c[t][1]+"/"+(c[t][0]+c[t][1])+")"));return td}
function view(){
  const sel=document.getElementById("mod").value;
  const reps=sel==="*"?D.reports:[D.reports[+sel]];
  const total={},pk=new Map();
  for(const r of reps){addC(total,r.total);for(const p of r.packages){
    const key=(sel==="*"&&D.reports.length>1?r.module+" · ":"")+p.n;
    if(!pk.has(key))pk.set(key,{n:key,c:{},f:[]});const e=pk.get(key);addC(e.c,p.c);e.f.push(...p.f)}}
  return {total,pk:[...pk.values()]}
}
function ranges(a){const o=[];for(const n of [...a].sort((x,y)=>x-y)){const l=o[o.length-1];l&&n===l[1]+1?l[1]=n:o.push([n,n])}
  return o.map(r=>r[0]===r[1]?r[0]:r[0]+"-"+r[1]).join(", ")}
function detail(f){
  const td=el("td",{colspan:"6"});
  if(f.u.length)td.append(el("div",{},el("b",{},"Líneas sin cubrir ("+f.u.length+"): "),ranges(f.u)));
  if(f.p.length)td.append(el("div",{},el("b",{},"Líneas cubiertas en parte ("+f.p.length+"): "),ranges(f.p)));
  if(f.s&&D.repo)td.append(el("div",{},el("a",{href:D.repo+f.s,target:"_blank",rel:"noopener"},f.s)));
  let prev=null,tb=null;
  const box=el("div",{class:"scroll"});
  for(const [n,s,cb,b,t] of f.k||[]){
    if(prev===null||n!==prev+1){tb=el("table",{class:"code"});box.append(tb)}
    prev=n;const src=el("td",{class:"src"},t||" ");
    if(s==="p"&&b&&cb<b)src.append(el("em",{},cb+"/"+b+" ramas"));
    tb.append(el("tr",{class:s},el("td",{class:"no"},String(n)),src))}
  if(!f.k)box.append(el("div",{},"El código no se incluyó: no se encontró el archivo o el reporte superó su tamaño máximo."));
  td.append(box);return el("tr",{class:"lines"},td)
}
function key(x,k){if(k==="n")return x.n.toLowerCase();if(k==="ml")return (x.c.LINE||[0])[0];const v=pc(x.c,k);return v===null?-1:v}
function render(){
  const {total,pk}=view(),q=document.getElementById("q").value.trim().toLowerCase(),low=document.getElementById("low").checked;
  const cards=document.getElementById("cards");cards.replaceChildren();
  for(const t of ["LINE","BRANCH","INSTRUCTION","METHOD","CLASS"]){const v=pc(total,t),c=total[t]||[0,0];
    cards.append(el("div",{class:"card "+cls(v)},el("b",{},v===null?"—":v.toFixed(1)+"%"),el("span",{},LABEL[t]+" · "+c[1]+"/"+(c[0]+c[1]))))}
  const cmp=(a,b)=>{const x=key(a,sortK),y=key(b,sortK);return (x<y?-1:x>y?1:0)*(asc?1:-1)};
  const tb=document.getElementById("rows");tb.replaceChildren();
  for(const p of pk.sort(cmp)){
    const files=p.f.filter(f=>(!q||p.n.toLowerCase().includes(q)||f.n.toLowerCase().includes(q))&&(!low||(pc(f.c,"LINE")??100)<TH)).sort(cmp);
    if(!files.length&&(q||low))continue;
    const open=openP.has(p.n)||!!q||low;
    const tr=el("tr",{class:"pkg"+(open?" open":"")},el("td",{},p.n));
    for(const t of ["LINE","BRANCH","INSTRUCTION","METHOD"])tr.append(cell(p.c,t));
    tr.append(el("td",{},String((p.c.LINE||[0])[0])));
    tr.onclick=()=>{openP.has(p.n)?openP.delete(p.n):openP.add(p.n);render()};tb.append(tr);
    if(open)for(const f of files){const fr=el("tr",{class:"file"},el("td",{},f.n));
      for(const t of ["LINE","BRANCH","INSTRUCTION","METHOD"])fr.append(cell(f.c,t));
      fr.append(el("td",{},String((f.c.LINE||[0])[0])));tb.append(fr);
      if(f.u.length||f.p.length){fr.classList.add("has");const show=openF.has(f);fr.classList.toggle("open",show);
        fr.onclick=()=>{show?openF.delete(f):openF.add(f);render()};if(show)tb.append(detail(f))}}
  }
  document.querySelectorAll("th").forEach(h=>{h.classList.toggle("s",h.dataset.k===sortK);h.classList.toggle("asc",h.dataset.k===sortK&&asc)});
}
const ms=document.getElementById("mod");ms.append(el("option",{value:"*"},"__DEFAULT__ (todos los módulos)"));
D.reports.forEach((r,i)=>ms.append(el("option",{value:String(i)},r.module+(r.variant?" · "+r.variant:""))));
ms.onchange=()=>{openP.clear();render()};document.getElementById("q").oninput=render;document.getElementById("low").onchange=render;
document.querySelectorAll("th").forEach(h=>h.onclick=()=>{if(sortK===h.dataset.k)asc=!asc;else{sortK=h.dataset.k;asc=h.dataset.k==="n"}render()});
document.getElementById("foot").textContent=D.meta+" · "+D.reports.length+" reporte(s): "+D.reports.map(r=>r.path).join(", ");
render();
</script></body></html>
"""


def main():
    if len(sys.argv) < 4:
        print("uso: jacoco_report.py <salida.html> <summary.md> <reporte.xml>...", file=sys.stderr)
        return 2
    out, summary, paths = sys.argv[1], sys.argv[2], sys.argv[3:]
    threshold = float(os.environ.get("COVERAGE_THRESHOLD", "80"))
    title = os.environ.get("REPORT_TITLE", "proyecto")
    default = os.environ.get("DEFAULT_MODULE", "Proyecto")
    reports = []
    index, budget = index_sources(), [MAX_CODE_LINES]
    for p in paths:
        try:
            reports.append(parse(p, index, budget))
        except (ET.ParseError, OSError) as e:
            print(f"::warning::No se pudo leer {p}: {e}")
    if not reports:
        print("::warning::Ningún reporte JaCoCo válido")
        return 0
    meta = f"{title} · commit {os.environ.get('GITHUB_SHA', '')[:7]} · run {os.environ.get('GITHUB_RUN_NUMBER', '')}"
    e = os.environ
    repo = ""
    if e.get("GITHUB_SERVER_URL") and e.get("GITHUB_REPOSITORY") and e.get("GITHUB_SHA"):
        base = os.path.relpath(os.getcwd(), e.get("GITHUB_WORKSPACE") or os.getcwd()).strip("./")
        repo = f"{e['GITHUB_SERVER_URL']}/{e['GITHUB_REPOSITORY']}/blob/{e['GITHUB_SHA']}/" + (base + "/" if base else "")
    data = json.dumps({"reports": reports, "meta": meta, "repo": repo}, ensure_ascii=False, separators=(",", ":"))
    data = data.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
    page = (PAGE.replace("__THRESHOLD__", f"{threshold:g}")
            .replace("__DEFAULT__", json.dumps(default)[1:-1].replace("<", "").replace("&", ""))
            .replace("__TITLE__", title.replace("<", "").replace("&", ""))
            .replace("__DATA__", data))
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(page)

    total = {}
    for r in reports:
        add(total, r["total"])
    lines = ["### Cobertura JaCoCo", "",
             "| Módulo | Líneas | Ramas | Instrucciones | Métodos | Líneas sin cubrir |",
             "|---|---:|---:|---:|---:|---:|"]
    rows = [(f"**{default}**" if len(reports) > 1 else f"`{reports[0]['module']}`", total)]
    if len(reports) > 1:
        rows += [(f"`{r['module']}` · {r['variant']}", r["total"]) for r in reports]
    for name, c in rows:
        lines.append(f"| {name} | {fmt(pct(c, 'LINE'))} | {fmt(pct(c, 'BRANCH'))} | "
                     f"{fmt(pct(c, 'INSTRUCTION'))} | {fmt(pct(c, 'METHOD'))} | {c.get('LINE', [0, 0])[0]} |")
    files = [(pct(f["c"], "LINE"), f["c"].get("LINE", [0, 0])[0], p["n"], f["n"])
             for r in reports for p in r["packages"] for f in p["f"] if f["c"].get("LINE", [0, 0])[0] > 0]
    files.sort(key=lambda x: -x[1])
    if files:
        lines += ["", "<details><summary>Archivos con más líneas sin cubrir</summary>", "",
                  "| Archivo | Líneas | Sin cubrir |", "|---|---:|---:|"]
        lines += [f"| `{(pk + '/' + fn).replace('|', '/').replace('`', '')}` | {fmt(v)} | {m} |" for v, m, pk, fn in files[:15]]
        lines += ["", "</details>"]
    lines += ["", "Reporte interactivo: artifact **jacoco-coverage-report** del run.", ""]
    with open(summary, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"Reporte JaCoCo: {out} ({len(reports)} módulo(s), líneas {fmt(pct(total, 'LINE'))})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
