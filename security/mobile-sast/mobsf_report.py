#!/usr/bin/env python3
import json
import os
import sys

BLOCKING = {"WARNING", "ERROR"}
data = json.load(open(sys.argv[1], encoding="utf-8"))
results = data.get("results") or {}
errors = data.get("errors") or []

rows = []
for rule, item in sorted(results.items()):
    meta = item.get("metadata", {})
    sev = str(meta.get("severity", "")).upper()
    locs = [f"{f.get('file_path')}:{(f.get('match_lines') or [0])[0]}" for f in item.get("files") or []]
    rows.append((sev, rule, meta.get("description", ""), locs))

order = {"ERROR": 0, "WARNING": 1, "INFO": 2}
rows.sort(key=lambda r: (order.get(r[0], 3), r[1]))
blocking = [r for r in rows if r[0] in BLOCKING]

for sev, rule, desc, locs in rows:
    where = f" ({', '.join(locs[:5])}{' …' if len(locs) > 5 else ''})" if locs else ""
    level = {"ERROR": "error", "WARNING": "warning"}.get(sev, "notice")
    print(f"::{level}::mobsfscan {sev} {rule}{where}: {desc}")
for e in errors:
    print(f"::error::mobsfscan no completó el análisis: {e}")

summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a", encoding="utf-8") as f:
        f.write("### mobsfscan\n\n| Severidad | Regla | Archivos |\n|---|---|---|\n")
        for sev, rule, _, locs in rows:
            f.write(f"| {sev} | `{rule}` | {len(locs) or '-'} |\n")
        if not rows:
            f.write("| - | sin hallazgos | - |\n")
        if errors:
            f.write(f"\n**Análisis incompleto:** {'; '.join(errors)}\n")

print(f"mobsfscan: {len(rows)} reglas con hallazgos, {len(blocking)} bloqueantes (WARNING/ERROR)")
sys.exit(1 if blocking or errors else 0)
