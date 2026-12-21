#!/usr/bin/env python3
"""Resultado del análisis SonarQube para el desarrollador.

1. Lee report-task.txt del scanner y espera a que SonarQube procese el análisis (Compute Engine).
2. Consulta el Quality Gate del análisis, las métricas, los issues abiertos y los security hotspots
   (del PR o de la rama).
3. Trae el código de los archivos con issues, hotspots o líneas sin cubrir, y la explicación de cada regla.
4. Escribe: reporte HTML autocontenido (<out-dir>/index.html), resumen en GITHUB_STEP_SUMMARY,
   anotaciones en el diff del PR (hasta MAX_ANNOTATIONS) y outputs quality-gate / dashboard-url / summary
   (JSON con condiciones y métricas, para el comentario del PR).

Sale con 1 solo si el análisis no se pudo procesar (timeout o tarea fallida); el corte por Quality Gate
lo hace el paso siguiente de la action. Variables: SONAR_HOST_URL, SONAR_TOKEN, KEY, MODE (pr|branch),
PR_NUMBER, BRANCH, TASK_FILE, OUT_DIR, TIMEOUT, BASE_DIR (prefijo de rutas para anotaciones).
"""
import base64
import json
import os
import sys
import textwrap
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from sonar_html import coverage_of, ranges_text, render  # noqa: E402

E = os.environ
HOST = E["SONAR_HOST_URL"].rstrip("/")
KEY = E["KEY"]
MODE = E["MODE"]
SCOPE = {"pullRequest": E.get("PR_NUMBER", "")} if MODE == "pr" else {"branch": E.get("BRANCH", "")}
AUTH = "Basic " + base64.b64encode((E["SONAR_TOKEN"] + ":").encode()).decode()
MAX_ANNOTATIONS = int(E.get("MAX_ANNOTATIONS", "10"))
MAX_LOG_ROWS = 50
MAX_FILES = 200
MAX_HOTSPOTS = 50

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


def repo_path(path):
    base = E.get("BASE_DIR", ".").strip("./")
    return f"{base}/{path}" if base else path


def parallel(fn, items):
    items = list(items)
    with ThreadPoolExecutor(8) as pool:
        return dict(zip(items, pool.map(fn, items)))


def file_measures():
    keys = ["coverage", "uncovered_lines", "uncovered_conditions", "duplicated_lines", "duplicated_lines_density"]
    out, page = [], 1
    while page <= 20:
        r = api("api/measures/component_tree", component=KEY, strategy="leaves", qualifiers="FIL", ps=500, p=page,
                metricKeys=",".join(keys + ["new_" + k for k in keys]), **SCOPE)
        batch = r.get("components", [])
        out += [{"component": c["key"], "file": c.get("path") or path_of(c["key"]),
                 "m": {m["metric"]: float(measure_value(m) or 0) for m in c.get("measures", [])}} for c in batch]
        if page * 500 >= r.get("paging", {}).get("total", 0) or not batch:
            break
        page += 1
    return out


def source_lines(component):
    try:
        return api("api/sources/lines", key=component, **SCOPE).get("sources")
    except (urllib.error.URLError, OSError, ValueError) as e:
        return e


def detail(rows, hotspots):
    files = safe(file_measures, [])
    pending = [f for f in files if f["m"].get("uncovered_lines") or f["m"].get("uncovered_conditions")
               or f["m"].get("new_uncovered_lines") or f["m"].get("new_uncovered_conditions")]
    pending.sort(key=lambda f: [-f["m"].get(k, 0) for k in ("new_uncovered_lines", "new_uncovered_conditions", "uncovered_lines",
                                                              "uncovered_conditions")])
    shown = pending[:MAX_FILES]
    wanted = [f["component"] for f in shown] + [r["component"] for r in rows if r["line"]][:MAX_FILES] \
        + [x.get("component", "") for x in hotspots[:MAX_HOTSPOTS] if x.get("line")]
    fetched = parallel(source_lines, dict.fromkeys(wanted))
    errors = [e for e in fetched.values() if isinstance(e, Exception)]
    sources = {k: v for k, v in fetched.items() if isinstance(v, list)}
    note = ""
    if errors:
        denied = any(getattr(e, "code", 0) in (401, 403) for e in errors)
        note = "SonarQube no entregó el código de algunos archivos" + (
            ": el usuario del token necesita el permiso See Source Code en el proyecto." if denied else f" ({errors[0]}).")
        print(f"::warning::{cmd_escape(note)}")

    coverage = []
    for f in shown:
        m = f["m"]
        lines = coverage_of(sources[f["component"]]) if f["component"] in sources else None
        new = bool(m.get("new_uncovered_lines") or m.get("new_uncovered_conditions"))
        counts = f"{int(m.get('uncovered_lines', 0))} líneas y {int(m.get('uncovered_conditions', 0))} ramas sin cubrir"
        if new:
            counts += f" · en código nuevo: {int(m.get('new_uncovered_lines', 0))} líneas y {int(m.get('new_uncovered_conditions', 0))} ramas"
        pct = [f"nuevo {fmt(m['new_coverage'], 'pct')}"] if "new_coverage" in m else []
        pct += [f"total {fmt(m['coverage'], 'pct')}"] if "coverage" in m else []
        coverage.append({"component": f["component"], "file": f["file"], "path": repo_path(f["file"]), "lines": lines, "new": new,
                         "counts": counts, "coverage": " · ".join(pct),
                         "url": scope_url("component_measures", metric="new_uncovered_lines" if new else "uncovered_lines",
                                          selected=f["component"])})
    dups = sorted((f for f in files if f["m"].get("duplicated_lines") or f["m"].get("new_duplicated_lines")),
                  key=lambda f: (-f["m"].get("new_duplicated_lines", 0), -f["m"].get("duplicated_lines", 0)))
    duplications = [{"file": f["file"], "new": fmt(f["m"].get("new_duplicated_lines"), "int"), "total": fmt(f["m"].get("duplicated_lines"), "int"),
                     "density": fmt(f["m"].get("duplicated_lines_density"), "pct")} for f in dups[:MAX_FILES]]

    def rule(key):
        try:
            return api("api/rules/show", key=key).get("rule", {})
        except (urllib.error.URLError, OSError, ValueError):
            return {}

    def hotspot(key):
        try:
            return api("api/hotspots/show", hotspot=key).get("rule", {})
        except (urllib.error.URLError, OSError, ValueError):
            return {}

    rules = parallel(rule, dict.fromkeys(r["rule"] for r in rows if r["rule"]))
    spot_rules = parallel(hotspot, [x["key"] for x in hotspots[:MAX_HOTSPOTS] if x.get("key")])
    spots = [{"component": x.get("component", ""), "file": path_of(x.get("component", "")), "path": repo_path(path_of(x.get("component", ""))),
              "line": x.get("line") or "", "msg": x.get("message", ""), "prob": x.get("vulnerabilityProbability", ""),
              "category": x.get("securityCategory", ""), "rule": spot_rules.get(x.get("key"), {}),
              "url": scope_url("security_hotspots", hotspots=x.get("key", ""))} for x in hotspots[:MAX_HOTSPOTS]]
    return {"sources": sources, "rules": rules, "coverage": coverage, "coverage_total": len(pending), "coverage_note": note,
            "duplications": duplications, "hotspots": spots}


def log_table(title, headers, rows, limits):
    def cell(value, limit):
        text = " ".join("".join(ch if ch.isprintable() else " " for ch in str(value)).replace("##[", "# [").split())
        return textwrap.wrap(text, limit) or [""]

    cells = [[cell(v, n) for v, n in zip(row, limits)] for row in [headers, *rows]]
    widths = [max(len(line) for row in cells for line in row[i]) for i in range(len(headers))]

    def rule(left, mid, right):
        return left + mid.join("─" * (w + 2) for w in widths) + right

    out = ["", title, rule("┌", "┬", "┐")]
    for n, row in enumerate(cells):
        if n:
            out.append(rule("├", "┼", "┤"))
        for k in range(max(len(c) for c in row)):
            out.append("│" + "│".join(f" {(c[k] if k < len(c) else ''):<{w}} " for c, w in zip(row, widths)) + "│")
    out.append(rule("└", "┴", "┘"))
    print("\n".join(out))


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
                     "component": i.get("component", ""), "path": repo_path(path_of(i.get("component", ""))),
                     "end": i.get("textRange", {}).get("endLine") or "", "tags": i.get("tags") or [],
                     "flows": [{"file": path_of(p.get("component", i.get("component", ""))), "msg": p.get("msg", ""),
                                "line": p.get("textRange", {}).get("startLine", "")}
                               for fl in i.get("flows") or [] for p in fl.get("locations") or []][:10],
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

    d = detail(rows, hotspots)
    sha = E.get("GITHUB_SHA", "")
    repo_url = f"{E['GITHUB_SERVER_URL']}/{E['GITHUB_REPOSITORY']}/blob/{sha}/" if E.get("GITHUB_SERVER_URL") and E.get("GITHUB_REPOSITORY") and sha else ""
    page = render({**d, "key": KEY, "mode": MODE, "scope": scope_txt, "status": status, "version": E.get("PROJECT_VERSION", ""),
                   "commit": sha[:7], "dashboard": dashboard, "repo_url": repo_url, "conditions": conditions, "metrics": metrics,
                   "issues": rows, "issue_total": issue_total, "hotspot_total": hotspot_total})
    out_dir = E["OUT_DIR"]
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    with open(os.path.join(out_dir, "sonar-result.json"), "w", encoding="utf-8") as f:
        json.dump({"project": KEY, "scope": SCOPE, "qualityGate": qg, "measures": measures, "issuesTotal": issue_total,
                   "issues": rows, "hotspotsTotal": hotspot_total,
                   "uncovered": [{"file": f["file"], **{k: ranges_text(v) for k, v in (f["lines"] or {}).items()}} for f in d["coverage"]]}, f, ensure_ascii=False, indent=1)
    if conditions:
        log_table("Condiciones del Quality Gate", ["Condición", "Valor", "Umbral", "Estado"],
                  [[c["name"], c["value"], c["threshold"], "OK" if c["ok"] else "FALLA"] for c in conditions], [40, 12, 12, 8])
    if rows:
        shown = f" (los {MAX_LOG_ROWS} más severos)" if len(rows) > MAX_LOG_ROWS else ""
        log_table(f"Issues abiertos: {issue_total}{shown}", ["Severidad", "Tipo", "Archivo y línea", "Regla", "Mensaje"],
                  [[r["sev"], r["type"], f"{r['file']}:{r['line']}" if r["line"] else r["file"], r["rule"], r["msg"]]
                   for r in rows[:MAX_LOG_ROWS]], [10, 16, 90, 45, 70])
    if hotspots:
        shown = f" (los primeros {MAX_LOG_ROWS})" if len(hotspots) > MAX_LOG_ROWS else ""
        log_table(f"Security hotspots por revisar: {hotspot_total}{shown}", ["Probabilidad", "Categoría", "Archivo y línea", "Mensaje"],
                  [[x.get("vulnerabilityProbability", ""), x.get("securityCategory", ""),
                    path_of(x.get("component", "")) + (f":{x['line']}" if x.get("line") else ""), x.get("message", "")]
                   for x in hotspots[:MAX_LOG_ROWS]], [12, 24, 90, 70])
    print()
    print(f"Quality Gate {status} · {issue_total} issues · {hotspot_total} hotspots · {dashboard}")
    if failed:
        print("Condiciones fallidas: " + ", ".join(METRIC_LABEL.get(c.get("metricKey", ""), c.get("metricKey", "")) for c in failed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
