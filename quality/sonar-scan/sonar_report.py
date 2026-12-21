#!/usr/bin/env python3
"""Resultado del análisis SonarQube para el desarrollador.

1. Lee report-task.txt del scanner y espera a que SonarQube procese el análisis (Compute Engine).
2. Consulta el Quality Gate del análisis, las métricas, los issues abiertos y los security hotspots
   (del PR o de la rama).
3. Escribe: reporte HTML autocontenido (<out-dir>/index.html), resumen en GITHUB_STEP_SUMMARY,
   anotaciones en el diff del PR (hasta MAX_ANNOTATIONS) y outputs quality-gate / dashboard-url / summary
   (JSON con condiciones y métricas, para el comentario del PR).

Sale con 1 solo si el análisis no se pudo procesar (timeout o tarea fallida); el corte por Quality Gate
lo hace el paso siguiente de la action. Variables: SONAR_HOST_URL, SONAR_TOKEN, KEY, MODE (pr|branch),
PR_NUMBER, BRANCH, TASK_FILE, OUT_DIR, TIMEOUT, BASE_DIR (prefijo de rutas para anotaciones).
"""
import base64
import html
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

E = os.environ
HOST = E["SONAR_HOST_URL"].rstrip("/")
KEY = E["KEY"]
MODE = E["MODE"]
SCOPE = {"pullRequest": E.get("PR_NUMBER", "")} if MODE == "pr" else {"branch": E.get("BRANCH", "")}
AUTH = "Basic " + base64.b64encode((E["SONAR_TOKEN"] + ":").encode()).decode()
MAX_ANNOTATIONS = int(E.get("MAX_ANNOTATIONS", "10"))

SEV_ORDER = {"BLOCKER": 0, "CRITICAL": 1, "HIGH": 1, "MAJOR": 2, "MEDIUM": 2, "MINOR": 3, "LOW": 3, "INFO": 4}
TYPE_ES = {"BUG": "Bug", "VULNERABILITY": "Vulnerabilidad", "CODE_SMELL": "Code smell",
           "RELIABILITY": "Confiabilidad", "SECURITY": "Seguridad", "MAINTAINABILITY": "Mantenibilidad"}
METRICS = [
    ("new_violations", "violations", "Issues", "int"),
    ("new_bugs", "bugs", "Bugs", "int"),
    ("new_vulnerabilities", "vulnerabilities", "Vulnerabilidades", "int"),
    ("new_security_hotspots", "security_hotspots", "Security hotspots", "int"),
    ("new_code_smells", "code_smells", "Code smells", "int"),
    ("new_coverage", "coverage", "Cobertura", "pct"),
    ("new_duplicated_lines_density", "duplicated_lines_density", "Duplicación", "pct"),
    ("new_reliability_rating", "reliability_rating", "Confiabilidad", "rating"),
    ("new_security_rating", "security_rating", "Seguridad", "rating"),
    ("new_maintainability_rating", "sqale_rating", "Mantenibilidad", "rating"),
    ("new_lines", "ncloc", "Líneas de código", "int"),
]
METRIC_LABEL = {m: label for n, o, label, _ in METRICS for m in (n, o)}


def api(path, **params):
    q = urllib.parse.urlencode({k: v for k, v in params.items() if v not in (None, "")})
    req = urllib.request.Request(f"{HOST}/{path}?{q}", headers={"Authorization": AUTH, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310 (HOST validado en la action)
        return json.load(r)


def safe(fn, default):
    try:
        return fn()
    except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
        print(f"::warning::SonarQube API: {e}")
        return default


def output(name, value):
    with open(E["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"{name}={value}\n")


def read_task(path):
    props = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            k, sep, v = line.strip().partition("=")
            if sep:
                props[k] = v
    return props


def wait_task(task_id, timeout):
    deadline = time.time() + timeout
    delay = 3
    while True:
        task = api("api/ce/task", id=task_id)["task"]
        status = task.get("status")
        if status in ("SUCCESS", "FAILED", "CANCELED"):
            return task
        if time.time() > deadline:
            raise TimeoutError(f"SonarQube no terminó de procesar el análisis en {timeout}s (estado {status})")
        time.sleep(delay)
        delay = min(delay + 2, 10)


def scope_url(path, **params):
    params.update(SCOPE)
    params["id"] = KEY
    return f"{HOST}/{path}?{urllib.parse.urlencode(params)}"


def fmt(value, kind):
    if value in (None, ""):
        return "—"
    try:
        if kind == "pct":
            return f"{float(value):.1f}%"
        if kind == "rating":
            return "ABCDE"[max(0, min(4, int(float(value)) - 1))]
        return str(int(float(value)))
    except ValueError:
        return str(value)


def measure_value(m):
    if "value" in m:
        return m["value"]
    if isinstance(m.get("period"), dict):
        return m["period"].get("value")
    periods = m.get("periods") or []
    return periods[0].get("value") if periods else None


def severity(issue):
    if issue.get("severity"):
        return issue["severity"], issue.get("type", "")
    impacts = issue.get("impacts") or [{}]
    top = sorted(impacts, key=lambda i: SEV_ORDER.get(i.get("severity", "INFO"), 9))[0]
    return top.get("severity", "INFO"), top.get("softwareQuality", "")


def path_of(component):
    return component.split(":", 1)[1] if ":" in component else component


def cmd_escape(s, prop=False):
    s = str(s).replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    return s.replace(":", "%3A").replace(",", "%2C") if prop else s


def md(s):
    return str(s).replace("|", "\\|").replace("\n", " ").replace("<", "&lt;")


def main():
    task_file = E["TASK_FILE"]
    if not os.path.isfile(task_file):
        print(f"::error::No se encontró {task_file}: el scanner no publicó el análisis")
        return 1
    task_props = read_task(task_file)
    dashboard = task_props.get("dashboardUrl", "")
    if not dashboard.startswith(HOST + "/"):
        dashboard = scope_url("dashboard")
    output("dashboard-url", dashboard)

    try:
        task = wait_task(task_props["ceTaskId"], int(E.get("TIMEOUT", "300")))
    except (KeyError, TimeoutError, urllib.error.URLError, OSError, ValueError) as e:
        print(f"::error::{e}")
        output("quality-gate", "ERROR")
        return 1
    if task.get("status") != "SUCCESS":
        print(f"::error::SonarQube no pudo procesar el análisis: {task.get('status')} {task.get('errorMessage', '')}")
        output("quality-gate", "ERROR")
        return 1

    qg = safe(lambda: api("api/qualitygates/project_status", analysisId=task.get("analysisId"))["projectStatus"], {})
    status = qg.get("status", "NONE")
    output("quality-gate", status if status in ("OK", "ERROR", "WARN", "NONE") else "NONE")

    keys = ",".join(m for row in METRICS for m in row[:2])
    comp = safe(lambda: api("api/measures/component", component=KEY, metricKeys=keys, **SCOPE)["component"], {})
    measures = {m["metric"]: measure_value(m) for m in comp.get("measures", [])}

    issues = safe(lambda: api("api/issues/search", componentKeys=KEY, resolved="false", ps=500, s="SEVERITY",
                              asc="true", **SCOPE), {})
    issue_list = issues.get("issues", [])
    issue_total = issues.get("total", issues.get("paging", {}).get("total", len(issue_list)))
    hs = safe(lambda: api("api/hotspots/search", projectKey=KEY, status="TO_REVIEW", ps=500, **SCOPE), {})
    hotspots = hs.get("hotspots", [])
    hotspot_total = hs.get("paging", {}).get("total", len(hotspots))

    rows = []
    for i in issue_list:
        sev, typ = severity(i)
        rows.append({"sev": sev, "type": TYPE_ES.get(typ, typ), "rule": i.get("rule", ""), "file": path_of(i.get("component", "")),
                     "line": i.get("line") or i.get("textRange", {}).get("startLine") or "", "msg": i.get("message", ""),
                     "effort": i.get("effort", ""), "url": scope_url("project/issues", open=i.get("key", ""))})
    rows.sort(key=lambda r: SEV_ORDER.get(r["sev"], 9))

    if MODE == "pr":
        base = E.get("BASE_DIR", ".").strip("./")
        for r in rows[:MAX_ANNOTATIONS]:
            f = f"{base}/{r['file']}" if base else r["file"]
            props = f"file={cmd_escape(f, True)},title={cmd_escape('Sonar ' + r['sev'] + ' · ' + r['rule'], True)}"
            if r["line"]:
                props += f",line={int(r['line'])}"
            level = "error" if SEV_ORDER.get(r["sev"], 9) <= 1 else "warning"
            print(f"::{level} {props}::{cmd_escape(r['msg'])}")

    scope_txt = f"PR #{SCOPE.get('pullRequest')}" if MODE == "pr" else f"rama {SCOPE.get('branch')}"
    icon = {"OK": "✅", "ERROR": "❌", "WARN": "⚠️"}.get(status, "➖")

    s = [f"### SonarQube · Quality Gate {icon} `{status}` ({md(scope_txt)})", "", f"[Abrir en SonarQube]({dashboard})", ""]
    failed = [c for c in qg.get("conditions", []) if c.get("status") == "ERROR"]
    conditions = []
    for c in sorted(qg.get("conditions", []), key=lambda c: c.get("status") != "ERROR"):
        mk = c.get("metricKey", "")
        kind = next((k for n, o, _, k in METRICS if mk in (n, o)), "int" if "rating" not in mk else "rating")
        limit = {"LT": "≥", "GT": "≤"}.get(c.get("comparator", ""), c.get("comparator", ""))
        conditions.append({"name": METRIC_LABEL.get(mk, mk), "value": fmt(c.get("actualValue"), kind),
                           "threshold": f"{limit} {fmt(c.get('errorThreshold'), kind)}", "ok": c.get("status") != "ERROR"})
    metrics = [{"name": label, "new": fmt(measures.get(new), kind), "total": fmt(measures.get(overall), kind)}
               for new, overall, label, kind in METRICS]
    output("summary", json.dumps({"conditions": conditions, "metrics": metrics, "issues": issue_total,
                                  "hotspots": hotspot_total}, ensure_ascii=False, separators=(",", ":")))
    if conditions:
        s += ["| Condición | Valor | Umbral | Estado |", "|---|---:|---:|:---:|"]
        for c in conditions:
            s.append(f"| {md(c['name'])} | {c['value']} | {c['threshold']} | {'✅' if c['ok'] else '❌'} |")
        s.append("")
    s += ["| Métrica | Código nuevo | Total |", "|---|---:|---:|"]
    for m in metrics:
        s.append(f"| {m['name']} | {m['new']} | {m['total']} |")
    s += ["", f"**Issues abiertos:** {issue_total} · **Hotspots por revisar:** {hotspot_total}", ""]
    if rows:
        s += ["<details><summary>Issues (los 20 más severos)</summary>", "",
              "| Severidad | Tipo | Archivo | Mensaje |", "|---|---|---|---|"]
        for r in rows[:20]:
            loc = f"{r['file']}:{r['line']}" if r["line"] else r["file"]
            s.append(f"| {r['sev']} | {md(r['type'])} | [`{md(loc)}`]({r['url']}) | {md(r['msg'])} |")
        s += ["", "</details>", ""]
    s += ["Reporte completo: artifact **sonar-report** del run.", ""]
    with open(E["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        f.write("\n".join(s) + "\n")

    h = html.escape
    out_dir = E["OUT_DIR"]
    os.makedirs(out_dir, exist_ok=True)
    cond_html = "".join(
        f"<tr class='{'bad' if c.get('status') == 'ERROR' else ''}'><td>{h(METRIC_LABEL.get(c.get('metricKey', ''), c.get('metricKey', '')))}</td>"
        f"<td>{h(str(c.get('actualValue', '—')))}</td><td>{h(c.get('comparator', ''))} {h(str(c.get('errorThreshold', '')))}</td>"
        f"<td>{'❌' if c.get('status') == 'ERROR' else '✅'}</td></tr>" for c in qg.get("conditions", []))
    metric_html = "".join(
        f"<div class='card'><span>{h(label)}</span><b>{h(fmt(measures.get(new), kind))}</b>"
        f"<small>total {h(fmt(measures.get(overall), kind))}</small></div>" for new, overall, label, kind in METRICS)
    issue_html = "".join(
        f"<tr data-sev='{h(r['sev'])}'><td class='sev {h(r['sev'])}'>{h(r['sev'])}</td><td>{h(r['type'])}</td>"
        f"<td><a href='{h(r['url'])}' target='_blank' rel='noopener'>{h(r['file'])}{':' + h(str(r['line'])) if r['line'] else ''}</a></td>"
        f"<td>{h(r['msg'])}</td><td>{h(r['rule'])}</td><td>{h(r['effort'])}</td></tr>" for r in rows)
    hs_html = "".join(
        f"<tr><td class='sev {h(x.get('vulnerabilityProbability', ''))}'>{h(x.get('vulnerabilityProbability', ''))}</td>"
        f"<td>{h(x.get('securityCategory', ''))}</td><td><a href='{h(scope_url('security_hotspots', hotspots=x.get('key', '')))}' "
        f"target='_blank' rel='noopener'>{h(path_of(x.get('component', '')))}{':' + h(str(x['line'])) if x.get('line') else ''}</a></td>"
        f"<td>{h(x.get('message', ''))}</td></tr>" for x in hotspots)
    more = f"<p class='muted'>Se muestran {len(rows)} de {issue_total} issues.</p>" if issue_total > len(rows) else ""
    page = f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SonarQube · {h(KEY)} · {h(scope_txt)}</title>
<style>
body{{font:14px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#1f2328}}header,main{{padding:16px 24px}}
header{{border-bottom:1px solid #d1d9e0}}h1{{font-size:18px;margin:0 0 4px}}h2{{font-size:16px;margin:24px 0 8px}}
.gate{{display:inline-block;padding:4px 10px;border-radius:6px;font-weight:700;color:#fff;background:#59636e}}
.gate.OK{{background:#1a7f37}}.gate.ERROR{{background:#cf222e}}.gate.WARN{{background:#9a6700}}.muted{{color:#59636e}}
.cards{{display:flex;gap:10px;flex-wrap:wrap}}.card{{border:1px solid #d1d9e0;border-radius:8px;padding:8px 12px;min-width:130px}}
.card span,.card small{{display:block;color:#59636e;font-size:12px}}.card b{{font-size:20px}}
table{{border-collapse:collapse;width:100%}}th,td{{padding:6px 8px;border-bottom:1px solid #d1d9e0;text-align:left;vertical-align:top}}
th{{background:#f6f8fa}}tr.bad td{{background:#ffebe9}}.sev{{font-weight:600;white-space:nowrap}}
.BLOCKER,.CRITICAL,.HIGH{{color:#cf222e}}.MAJOR,.MEDIUM{{color:#9a6700}}.MINOR,.LOW,.INFO{{color:#59636e}}
input,select{{font:inherit;padding:6px 8px;border:1px solid #d1d9e0;border-radius:6px;margin:0 8px 8px 0}}a{{color:#0969da}}
</style></head><body>
<header><h1>SonarQube · {h(KEY)}</h1><span class="gate {h(status)}">Quality Gate {h(status)}</span>
<span class="muted"> {h(scope_txt)} · versión {h(E.get('PROJECT_VERSION', ''))} · commit {h(E.get('GITHUB_SHA', '')[:7])}</span>
· <a href="{h(dashboard)}" target="_blank" rel="noopener">Abrir en SonarQube</a></header>
<main>
<h2>Condiciones del Quality Gate</h2>
<table><tr><th>Condición</th><th>Valor</th><th>Umbral</th><th></th></tr>{cond_html or "<tr><td colspan=4 class='muted'>Sin condiciones</td></tr>"}</table>
<h2>Métricas (código nuevo)</h2><div class="cards">{metric_html}</div>
<h2>Issues abiertos ({issue_total})</h2>
<input id="q" type="search" placeholder="Filtrar por archivo, mensaje o regla…"><select id="sev"><option value="">Todas las severidades</option>
{''.join(f"<option>{s_}</option>" for s_ in sorted({r['sev'] for r in rows}, key=lambda x: SEV_ORDER.get(x, 9)))}</select>
<table id="issues"><tr><th>Severidad</th><th>Tipo</th><th>Archivo</th><th>Mensaje</th><th>Regla</th><th>Esfuerzo</th></tr>
{issue_html or "<tr><td colspan=6 class='muted'>Sin issues abiertos</td></tr>"}</table>{more}
<h2>Security hotspots por revisar ({hotspot_total})</h2>
<table><tr><th>Probabilidad</th><th>Categoría</th><th>Archivo</th><th>Mensaje</th></tr>
{hs_html or "<tr><td colspan=4 class='muted'>Sin hotspots por revisar</td></tr>"}</table>
</main>
<script>
"use strict";
const q=document.getElementById("q"),sv=document.getElementById("sev");
function f(){{const t=q.value.toLowerCase(),s=sv.value;document.querySelectorAll("#issues tr[data-sev]").forEach(r=>{{
r.hidden=(s&&r.dataset.sev!==s)||(t&&!r.textContent.toLowerCase().includes(t))}})}}
q.oninput=f;sv.onchange=f;
</script></body></html>
"""
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    with open(os.path.join(out_dir, "sonar-result.json"), "w", encoding="utf-8") as f:
        json.dump({"project": KEY, "scope": SCOPE, "qualityGate": qg, "measures": measures, "issuesTotal": issue_total,
                   "issues": rows, "hotspotsTotal": hotspot_total}, f, ensure_ascii=False, indent=1)
    print(f"Quality Gate {status} · {issue_total} issues · {hotspot_total} hotspots · {dashboard}")
    if failed:
        print("Condiciones fallidas: " + ", ".join(METRIC_LABEL.get(c.get("metricKey", ""), c.get("metricKey", "")) for c in failed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
