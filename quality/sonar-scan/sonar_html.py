import html
import re
from html.parser import HTMLParser

h = html.escape
KEEP = {"p", "pre", "code", "ul", "ol", "li", "h2", "h3", "h4", "strong", "em", "b", "i", "table", "tr", "th", "td"}
SECTIONS = {"introduction": "", "root_cause": "¿Por qué es un problema?", "assess_the_problem": "Evalúa el riesgo",
            "how_to_fix": "¿Cómo corregirlo?", "resources": "Más información", "default": ""}


class Clean(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.open, self.skip = [], [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        elif tag == "br":
            self.out.append("<br>")
        elif tag in KEEP and not self.skip:
            self.out.append(f"<{tag}>")
            self.open.append(tag)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        elif tag in self.open:
            while self.open:
                last = self.open.pop()
                self.out.append(f"</{last}>")
                if last == tag:
                    break

    def handle_data(self, data):
        if not self.skip:
            self.out.append(h(data))


def clean(text):
    p = Clean()
    p.feed(text or "")
    p.close()
    return "".join(p.out) + "".join(f"</{t}>" for t in reversed(p.open))


def plain(code):
    return html.unescape(re.sub(r"<[^>]*>", "", code or ""))


def ranges(numbers):
    out = []
    for n in sorted(set(numbers)):
        if out and n == out[-1][1] + 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return out


def ranges_text(numbers):
    return ", ".join(str(a) if a == b else f"{a}-{b}" for a, b in ranges(numbers))


def state(line):
    if "lineHits" not in line:
        return ""
    if line["lineHits"] == 0:
        return "un"
    return "part" if line.get("conditions", 0) > line.get("coveredConditions", 0) else "cov"


def coverage_of(lines):
    un = [x for x in lines if state(x) == "un"]
    part = [x for x in lines if state(x) == "part"]
    return {"uncovered": [x["line"] for x in un], "partial": [x["line"] for x in part],
            "newUncovered": [x["line"] for x in un if x.get("isNew")], "newPartial": [x["line"] for x in part if x.get("isNew")]}


def hunks(lines, marked, context):
    wanted = {n + d for n in marked for d in range(-context, context + 1)}
    present = [x["line"] for x in lines if x["line"] in wanted]
    by = {x["line"]: x for x in lines}
    return [[by[n] for n in range(a, b + 1)] for a, b in ranges(present)]


TIPS = {"un": "Sin cubrir", "cov": "Cubierta"}


def code_table(lines, hot=(), message=""):
    out = ["<table class='code focus'>" if hot else "<table class='code'>"]
    last_hot = max(hot) if hot else None
    for x in lines:
        st = state(x)
        tip = TIPS.get(st, "")
        note = ""
        if st == "part":
            tip = f"Ramas cubiertas: {x.get('coveredConditions', 0)} de {x['conditions']}"
            note = f"<span class='note'>{x.get('coveredConditions', 0)}/{x['conditions']} ramas</span>"
        cls = " ".join(c for c in (st, "new" if x.get("isNew") else "", "hot" if x["line"] in hot else "") if c)
        out.append(f"<tr class='{cls}'><td class='n' title='{h(tip)}'>{x['line']}</td>"
                   f"<td class='c'>{h(plain(x.get('code')))}{note}</td></tr>")
        if x["line"] == last_hot and message:
            out.append(f"<tr><td></td><td><div class='bubble'>{h(message)}</div></td></tr>")
    return "".join(out) + "</table>"


def rule_html(rule):
    if not rule:
        return ""
    parts = []
    seen = set()
    for s in rule.get("descriptionSections") or []:
        key = s.get("key", "")
        body = clean(s.get("content"))
        if not body.strip() or key in seen:
            continue
        seen.add(key)
        title = SECTIONS.get(key, key)
        parts.append((f"<h4>{h(title)}</h4>" if title else "") + body)
    if not parts and rule.get("htmlDesc"):
        parts.append(clean(rule["htmlDesc"]))
    if not parts:
        return ""
    return f"<details class='rule'><summary>Explicación de la regla: {h(rule.get('name', ''))}</summary><div class='desc'>{''.join(parts)}</div></details>"


def location(d, path, line, url):
    link = f"<a href='{h(url)}' target='_blank' rel='noopener'>Ver en SonarQube</a>"
    if d["repo_url"]:
        anchor = f"#L{line}" if line else ""
        link += f" · <a href='{h(d['repo_url'] + path + anchor)}' target='_blank' rel='noopener'>Ver en GitHub</a>"
    return link


def issue_block(d, r):
    lines = d["sources"].get(r["component"]) or []
    snippet = ""
    if lines and r["line"]:
        hot = set(range(int(r["line"]), int(r["end"] or r["line"]) + 1))
        near = set(sorted(hot)[:30])
        for hunk in hunks(lines, near, 4):
            snippet += code_table(hunk, near, r["msg"])
    flows = "".join(f"<li><code>{h(f['file'])}:{h(str(f['line']))}</code> {h(f['msg'])}</li>" for f in r["flows"])
    meta = " · ".join(h(x) for x in (r["type"], r["rule"], f"esfuerzo {r['effort']}" if r["effort"] else "",
                                       ", ".join(r["tags"])) if x)
    loc = f"{r['file']}{':' + str(r['line']) if r['line'] else ''}"
    return (f"<details class='item issue' data-sev='{h(r['sev'])}'><summary><span class='sev {h(r['sev'])}'>{h(r['sev'])}</span>"
            f"<span class='t'>{h(r['msg'])}<small>{h(loc)}</small></span></summary><div class='body'>"
            f"<p class='muted'>{meta}<br>{location(d, r['path'], r['line'], r['url'])}</p>{snippet}"
            f"{'<p>Ubicaciones relacionadas:</p><ul>' + flows + '</ul>' if flows else ''}{rule_html(d['rules'].get(r['rule']))}</div></details>")


def hotspot_block(d, x):
    lines = d["sources"].get(x["component"]) or []
    snippet = "".join(code_table(k, {x["line"]}, x["msg"]) for k in hunks(lines, [x["line"]], 4)) if lines and x["line"] else ""
    text = "".join(f"<h4>{t}</h4>{clean(x['rule'].get(k))}" for k, t in (
        ("riskDescription", "¿Cuál es el riesgo?"), ("vulnerabilityDescription", "Evalúa el riesgo"),
        ("fixRecommendations", "¿Cómo corregirlo?")) if x["rule"].get(k))
    rule = f"<details class='rule'><summary>Explicación: {h(x['rule'].get('name', ''))}</summary><div class='desc'>{text}</div></details>" if text else ""
    loc = f"{x['file']}{':' + str(x['line']) if x['line'] else ''}"
    return (f"<details class='item'><summary><span class='sev {h(x['prob'])}'>{h(x['prob'])}</span>"
            f"<span class='t'>{h(x['msg'])}<small>{h(loc)}</small></span></summary><div class='body'>"
            f"<p class='muted'>{h(x['category'])}<br>{location(d, x['path'], x['line'], x['url'])}</p>{snippet}{rule}</div></details>")


def coverage_block(d, f):
    cov = f["lines"]
    head = (f"<span class='t'>{h(f['file'])}<small>{h(f['counts'])}</small></span>"
            f"<span class='pct'>{h(f['coverage'])}</span>")
    if cov is None:
        body = f"<p class='muted'>Sin detalle por línea para este archivo. {location(d, f['path'], '', f['url'])}</p>"
        return f"<details class='item cov' data-new='{int(f['new'])}'><summary>{head}</summary><div class='body'>{body}</div></details>"
    rows = []
    for title, all_, new in (("Líneas sin cubrir", cov["uncovered"], cov["newUncovered"]),
                             ("Líneas con ramas sin cubrir", cov["partial"], cov["newPartial"])):
        if all_:
            rows.append(f"<div class='only-all'><b>{title} ({len(all_)}):</b> <code>{ranges_text(all_)}</code></div>")
        if new:
            rows.append(f"<div class='only-new'><b>{title} en código nuevo ({len(new)}):</b> <code>{ranges_text(new)}</code></div>")
    news = set(cov["newUncovered"] + cov["newPartial"])
    parts = []
    for k in hunks(d["sources"][f["component"]], cov["uncovered"] + cov["partial"], 3):
        is_new = any(x["line"] in news for x in k)
        parts.append(f"<div class='hunk' data-new='{int(is_new)}'>{code_table(k)}</div>")
    return (f"<details class='item cov' data-new='{int(bool(news))}'><summary>{head}</summary><div class='body'>"
            f"<p class='muted'>{location(d, f['path'], '', f['url'])}</p>{''.join(rows)}{''.join(parts)}</div></details>")


CSS = """
:root{--ok:#1a7f37;--warn:#9a6700;--bad:#cf222e;--muted:#59636e;--line:#d1d9e0;--bg:#f6f8fa}
*{box-sizing:border-box}body{font:14px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#1f2328}
header,main{padding:16px 24px;max-width:1280px;margin:0 auto}h1{font-size:18px;margin:0 0 6px}h2{font-size:16px;margin:28px 0 8px}h4{margin:12px 0 4px}
nav{position:sticky;top:0;background:#fff;border-bottom:1px solid var(--line);z-index:2}
nav div{max-width:1280px;margin:0 auto;padding:0 24px;display:flex;gap:20px;flex-wrap:wrap}nav a{padding:10px 0;color:#1f2328;text-decoration:none}
nav a:hover{text-decoration:underline}h2{scroll-margin-top:52px}
.gate{display:inline-block;padding:4px 10px;border-radius:6px;font-weight:700;color:#fff;background:#59636e}
.gate.OK{background:var(--ok)}.gate.ERROR{background:var(--bad)}.gate.WARN{background:var(--warn)}.muted{color:var(--muted)}
.cards{display:flex;gap:10px;flex-wrap:wrap}.card{border:1px solid var(--line);border-radius:8px;padding:8px 12px;min-width:130px}
.card span,.card small{display:block;color:var(--muted);font-size:12px}.card b{font-size:20px}
.grid{border-collapse:collapse;width:100%}.grid th,.grid td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.grid th{background:var(--bg)}.grid tr.bad td{background:#ffebe9}.num{text-align:right!important}
.sev{font-weight:600;font-size:12px;min-width:76px}.BLOCKER,.CRITICAL,.HIGH{color:var(--bad)}.MAJOR,.MEDIUM{color:var(--warn)}.MINOR,.LOW,.INFO{color:var(--muted)}
input,select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px;margin:0 8px 8px 0}input[type=search]{min-width:min(320px,100%)}a{color:#0969da}
.item{border:1px solid var(--line);border-radius:6px;margin:0 0 6px}.item>summary{display:flex;gap:12px;padding:8px 12px;cursor:pointer;align-items:baseline}
.item[open]>summary{border-bottom:1px solid var(--line);background:var(--bg)}.t{flex:1;min-width:0;overflow-wrap:anywhere}.t small{display:block;color:var(--muted)}
.pct{font-weight:600;white-space:nowrap}.body{padding:4px 12px 12px;overflow-x:auto}.body code{overflow-wrap:anywhere}
.code{border-collapse:collapse;width:100%;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;border:1px solid var(--line);margin:10px 0;background:#fff}
.code td{padding:0 8px;vertical-align:top}.code .n{color:var(--muted);text-align:right;width:52px;user-select:none}
.code .c{white-space:pre;tab-size:4}.code .cov .n{box-shadow:inset -4px 0 #4ac26b}.code .un .n{box-shadow:inset -4px 0 var(--bad)}.code .part .n{box-shadow:inset -4px 0 #d4a72c}
.code .un .c{background:#ffebe9}.code .part .c{background:#fff8c5}.code .new .n{background:#ddf4ff;color:#0550ae}.focus .un .c,.focus .part .c{background:none}.focus .hot .c{background:#ffebe9}
.note{color:var(--warn);margin-left:16px;font-weight:600}.bubble{white-space:normal;font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;border:1px solid var(--bad);border-radius:6px;padding:6px 10px;margin:4px 0;background:#fff}
.legend span{margin-right:16px}.legend i{display:inline-block;width:10px;height:10px;margin-right:5px}
.rule{margin-top:8px}.rule summary{cursor:pointer;color:#0969da}.desc{padding:4px 12px;border-left:3px solid var(--line);margin-top:6px}
.desc pre{background:var(--bg);padding:8px;overflow-x:auto}.new-only .only-all,.new-only .hunk[data-new="0"],.new-only .cov[data-new="0"]{display:none}
body:not(.new-only) .only-new{display:none}[hidden]{display:none!important}
@media print{nav,input,select{display:none}}
"""

JS = """
"use strict";
const $=i=>document.getElementById(i);
const hit=(e,t)=>!t||e.textContent.toLowerCase().includes(t);
function issues(){const t=$("q").value.toLowerCase(),s=$("sev").value;document.querySelectorAll(".issue").forEach(e=>{e.hidden=(s&&e.dataset.sev!==s)||!hit(e,t)})}
function cover(){document.body.classList.toggle("new-only",$("new").checked);const t=$("qc").value.toLowerCase();
document.querySelectorAll(".cov.item").forEach(e=>{e.hidden=!!t&&!e.querySelector(".t").textContent.toLowerCase().includes(t)});
$("none").hidden=!$("new").checked||!!document.querySelector('.cov.item[data-new="1"]')}
$("q").oninput=issues;$("sev").onchange=issues;$("qc").oninput=cover;$("new").onchange=cover;cover();
document.querySelectorAll("[data-all]").forEach(b=>b.onclick=()=>{const l=[...document.querySelectorAll(b.dataset.all)].filter(e=>!e.hidden);const o=l.some(e=>!e.open);l.forEach(e=>{e.open=o})});
"""


def render(d):
    conditions = "".join(
        f"<tr class='{'' if c['ok'] else 'bad'}'><td>{h(c['name'])}</td><td class='num'>{h(c['value'])}</td><td class='num'>{h(c['threshold'])}</td>"
        f"<td>{'✅ Cumple' if c['ok'] else '❌ Falla'}</td></tr>" for c in d["conditions"])
    metrics = "".join(f"<div class='card'><span>{h(m['name'])}</span><b>{h(m['new'])}</b><small>total {h(m['total'])}</small></div>"
                      for m in d["metrics"])
    sevs = "".join(f"<option>{h(s)}</option>" for s in dict.fromkeys(r["sev"] for r in d["issues"]))
    dup = "".join(f"<tr><td>{h(f['file'])}</td><td class='num'>{h(f['new'])}</td><td class='num'>{h(f['total'])}</td><td class='num'>{h(f['density'])}</td></tr>"
                  for f in d["duplications"])
    more = lambda shown, total, what: f"<p class='muted'>Se muestran {shown} de {total} {what}; el resto está en SonarQube.</p>" if total > shown else ""
    has_new = any(f["new"] for f in d["coverage"])
    checked = " checked" if d["mode"] == "pr" or has_new else ""
    note = f"<p class='muted'>{h(d['coverage_note'])}</p>" if d["coverage_note"] else ""
    button = lambda sel: f"<button type='button' data-all='{sel}'>Abrir / cerrar todo</button>"
    empty = lambda text: f"<p class='muted'>{text}</p>"
    return f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SonarQube · {h(d['key'])} · {h(d['scope'])}</title><style>{CSS}</style></head><body>
<header><h1>SonarQube · {h(d['key'])}</h1><span class="gate {h(d['status'])}">Quality Gate {h(d['status'])}</span>
<span class="muted"> {h(d['scope'])} · versión {h(d['version'])} · commit {h(d['commit'])}</span>
· <a href="{h(d['dashboard'])}" target="_blank" rel="noopener">Abrir en SonarQube</a></header>
<nav><div><a href="#gate">Resumen</a><a href="#issues">Issues ({d['issue_total']})</a><a href="#coverage">Líneas sin cubrir ({d['coverage_total']} archivos)</a>
<a href="#dup">Duplicación</a><a href="#hotspots">Hotspots ({d['hotspot_total']})</a></div></nav>
<main>
<h2 id="gate">Condiciones del Quality Gate</h2>
<table class="grid"><tr><th>Condición</th><th class="num">Valor</th><th class="num">Umbral</th><th>Estado</th></tr>{conditions or "<tr><td colspan=4 class='muted'>Sin condiciones</td></tr>"}</table>
<h2>Métricas (código nuevo)</h2><div class="cards">{metrics}</div>
<h2 id="issues">Issues abiertos ({d['issue_total']})</h2>
<input id="q" type="search" placeholder="Filtrar por archivo, mensaje o regla…"><select id="sev"><option value="">Todas las severidades</option>{sevs}</select>{button('.issue')}
{''.join(issue_block(d, r) for r in d['issues']) or empty('Sin issues abiertos')}{more(len(d['issues']), d['issue_total'], 'issues')}
<h2 id="coverage">Líneas sin cubrir</h2>
<input id="qc" type="search" placeholder="Filtrar archivo…"><label><input id="new" type="checkbox"{checked}> Solo código nuevo</label> {button('.cov.item')}
<p class="legend muted"><span><i style="background:#cf222e"></i>Sin cubrir</span><span><i style="background:#d4a72c"></i>Ramas sin cubrir</span><span><i style="background:#4ac26b"></i>Cubierta</span><span><i style="background:#ddf4ff"></i>Línea nueva</span></p>
{note}<p id="none" class="muted" hidden>El código nuevo no tiene líneas sin cubrir. Quita el filtro para ver el resto.</p>
{''.join(coverage_block(d, f) for f in d['coverage']) or empty('No hay líneas sin cubrir')}{more(len(d['coverage']), d['coverage_total'], 'archivos')}
<h2 id="dup">Duplicación por archivo</h2>
{f"<table class='grid'><tr><th>Archivo</th><th class='num'>Líneas duplicadas nuevas</th><th class='num'>Líneas duplicadas</th><th class='num'>% del archivo</th></tr>{dup}</table>" if dup else empty('Sin código duplicado')}
<h2 id="hotspots">Security hotspots por revisar ({d['hotspot_total']})</h2>
{''.join(hotspot_block(d, x) for x in d['hotspots']) or empty('Sin hotspots por revisar')}{more(len(d['hotspots']), d['hotspot_total'], 'hotspots')}
</main><script>{JS}</script></body></html>
"""
