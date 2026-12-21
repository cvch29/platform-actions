#!/usr/bin/env python3
import json
import os
import re
import sys
import urllib.parse

BLOCKING = {"WARNING", "ERROR"}
ORDER = {"ERROR": 0, "WARNING": 1, "INFO": 2}
ICON = {"ERROR": "❌", "WARNING": "⚠️"}
MAX_LOCS = 20
E = os.environ


def md(s):
    return re.sub(r"\s+", " ", str(s)).replace("|", "\\|").replace("<", "&lt;").replace("`", "'").strip()


def esc(s, prop=False):
    s = str(s).replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    return s.replace(":", "%3A").replace(",", "%2C") if prop else s


def real_line(path, line, match):
    attr = re.match(r"[\w.-]+:[\w.-]+(?==)", match or "")
    if line > 1 or not attr or not path.endswith(".xml"):
        return line
    try:
        with open(path, encoding="utf-8") as f:
            hits = [n for n, text in enumerate(f, 1) if re.search(re.escape(attr[0]) + r"\s*=", text)]
    except (OSError, UnicodeDecodeError):
        return line
    return hits[0] if len(hits) == 1 else line


def locations(item):
    locs = {}
    for f in item.get("files") or []:
        path = os.path.normpath(str(f.get("file_path", "")))
        line = int((f.get("match_lines") or [0])[0] or 0)
        locs[(path, real_line(path, line, f.get("match_string")))] = None
    return list(locs)


def link(path, line):
    text = f"`{md(path)}:{line}`" if line else f"`{md(path)}`"
    server, repo, sha = E.get("GITHUB_SERVER_URL"), E.get("GITHUB_REPOSITORY"), E.get("GITHUB_SHA")
    if not (server and repo and sha) or os.path.isabs(path) or path.startswith(".."):
        return text
    return f"[{text}]({server}/{repo}/blob/{sha}/{urllib.parse.quote(path)}{f'#L{line}' if line else ''})"


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        data = json.load(f)
    errors = data.get("errors") or []
    rows = []
    for rule, item in (data.get("results") or {}).items():
        meta = item.get("metadata", {})
        rows.append((str(meta.get("severity", "")).upper(), rule, meta.get("description", ""), meta.get("reference", ""), locations(item)))
    rows.sort(key=lambda r: (ORDER.get(r[0], 3), r[1]))
    blocking = [r for r in rows if r[0] in BLOCKING]
    info = [r for r in rows if r[0] not in BLOCKING]

    for sev, rule, desc, _, locs in rows:
        level = {"ERROR": "error", "WARNING": "warning"}.get(sev, "notice")
        title = esc(f"mobsfscan {sev} · {rule}", True)
        for path, line in locs[:MAX_LOCS] or [("", 0)]:
            where = (f"file={esc(path, True)}," if path else "") + (f"line={line}," if line else "")
            at = f" ({path}:{line})" if path else ""
            print(f"::{level} {where}title={title}::{esc(f'{rule}{at}: {desc}')}")
    for e in errors:
        print(f"::error::mobsfscan no completó el análisis: {esc(e)}")

    out = [f"### mobsfscan · {'❌ Bloqueado' if blocking or errors else '✅ Aprobado'}", "",
           f"**{len(blocking)}** reglas bloqueantes (WARNING / ERROR) · **{len(info)}** informativas", ""]
    if blocking:
        out += ["| Severidad | Regla | Archivo y línea | Descripción |", "|---|---|---|---|"]
        for sev, rule, desc, ref, locs in blocking:
            name = f"[`{rule}`]({ref})" if re.fullmatch(r"https://[^\s)|]+", ref) else f"`{rule}`"
            where = "<br>".join(link(*x) for x in locs[:MAX_LOCS]) or "Toda la app"
            if len(locs) > MAX_LOCS:
                where += f"<br>y {len(locs) - MAX_LOCS} más"
            out.append(f"| {ICON.get(sev, '')} {sev} | {name} | {where} | {md(desc)} |")
        out.append("")
    if info:
        out += ["<details><summary>Informativas: no bloquean</summary>", "", "| Regla | Archivo y línea | Descripción |", "|---|---|---|"]
        for _, rule, desc, _, locs in info:
            out.append(f"| `{rule}` | {'<br>'.join(link(*x) for x in locs[:MAX_LOCS]) or 'Toda la app'} | {md(desc)} |")
        out += ["", "</details>", ""]
    if errors:
        out += [f"**Análisis incompleto:** {md('; '.join(map(str, errors)))}", ""]
    if E.get("GITHUB_STEP_SUMMARY"):
        with open(E["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write("\n".join(out) + "\n")

    print(f"mobsfscan: {len(rows)} reglas con hallazgos, {len(blocking)} bloqueantes (WARNING/ERROR)")
    return 1 if blocking or errors else 0


if __name__ == "__main__":
    sys.exit(main())
