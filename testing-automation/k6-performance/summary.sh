#!/usr/bin/env bash
set -uo pipefail

LOGS="$1"
ESC=$(printf '\033')

cell() { sed -e 's/|/\\|/g' -e 's/`/'"'"'/g' | tr '\n' ' ' | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//'; }

clean() { sed -e "s/${ESC}\[[0-9;]*[A-Za-z]//g" -e '/^time=".*level=/d' "$1"; }

block() {
  clean "$1" | awk '
    !f && (/^[ \t]*█ / || /^[ \t]*(✓|✗) / || /^[ \t]*[a-z_]+\.\.\.\.*:/) { f = 1 }
    f'
}

metric() {
  grep -m1 -E "^[[:space:]]*((✓|✗) )?$1[.]{3,}:" | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]+/ /g; s/ $//'
}

thresholds() {
  awk -v OFS='\t' '
    /█ THRESHOLDS/ { t = 1; next }
    /█ TOTAL RESULTS/ { t = 0; next }
    {
      line = $0; sub(/^[ \t]+/, "", line); sub(/[ \t]+$/, "", line)
      if (line == "") next
      ok = (line ~ /^✓ /); bad = (line ~ /^✗ /)
      if (t) {
        if (ok || bad) {
          sub(/^(✓|✗) /, "", line)
          expr = "-"; val = line
          if (match(line, /^'\''[^'\'']*'\''/)) { expr = substr(line, 2, RLENGTH - 2); val = substr(line, RLENGTH + 1); sub(/^[ \t]+/, "", val) }
          print m, expr, val, (ok ? "Cumple" : "No cumple")
        } else m = line
      } else if ((ok || bad) && line ~ /^(✓|✗) [^ ]+\.\.\./) {
        sub(/^(✓|✗) /, "", line)
        name = line; sub(/\.\.\..*/, "", name)
        val = line; sub(/^[^:]*:[ \t]*/, "", val)
        print name, "-", val, (ok ? "Cumple" : "No cumple")
      }
    }'
}

failed_checks() {
  awk '
    /█ THRESHOLDS/ { t = 1; next }
    /█ TOTAL RESULTS/ { t = 0 }
    {
      line = $0; sub(/^[ \t]+/, "", line)
      if (pend != "") { if (line ~ /^↳/) { sub(/^↳[ \t]*/, "", line); print pend " (" line ")" } else print pend; pend = "" }
      if (!t && line ~ /^✗ / && line !~ /\.\.\./) { sub(/^✗ /, "", line); pend = line }
    }
    END { if (pend != "") print pend }'
}

first() { awk '{ print $1 }'; }

shopt -s nullglob
LOGFILES=("$LOGS"/*.log)

echo "### k6 · ${SVC} · perfil ${PROFILE}: ${RESULT}"
echo
echo "| | |"
echo "|---|---|"
echo "| Script | \`${SCRIPT}\` |"
echo "| Objetivo | \`${URL}\` |"
echo "| Runners | ${PAR} |"
echo "| TestRun | \`${NAME}\` (${STAGE:-sin estado}) |"
echo

if (( ${#LOGFILES[@]} == 0 )); then
  echo "No se encontraron pods runner del TestRun: revisa el log del job."
  exit 0
fi

echo "| Runner | Código | Requests | Req/s | Fallidas | p(95) | Checks | Iteraciones | VUs máx |"
echo "|---|---|---|---|---|---|---|---|---|"
for f in "${LOGFILES[@]}"; do
  base="${f%.log}"; n=$(basename "$base")
  code=$(cat "$base.code" 2>/dev/null); code="${code:-?}"
  b=$(block "$f")
  if [[ -z "$b" ]]; then
    echo "| $n | $code | sin resumen en el log | | | | | | |"
    continue
  fi
  reqs=$(metric http_reqs <<< "$b")
  failed=$(metric http_req_failed <<< "$b" | first)
  dur=$(metric http_req_duration <<< "$b")
  p95=$(grep -oE 'p\(95\)=[^ ]+' <<< "$dur" | head -1); p95="${p95#p(95)=}"
  checks=$(metric checks_succeeded <<< "$b" | first)
  [[ -n "$checks" ]] || checks=$(metric checks <<< "$b" | first)
  iters=$(metric iterations <<< "$b" | first)
  vus=$(metric vus_max <<< "$b" | first)
  echo "| $n | $code | $(first <<< "$reqs") | $(awk '{ print $2 }' <<< "$reqs") | ${failed:--} | ${p95:--} | ${checks:--} | ${iters:--} | ${vus:--} |"
done
echo

TH=""
for f in "${LOGFILES[@]}"; do
  n=$(basename "${f%.log}")
  rows=$(block "$f" | thresholds)
  [[ -z "$rows" ]] && continue
  while IFS=$'\t' read -r m e v r; do
    TH+="| $n | \`$(cell <<< "$m")\` | \`$(cell <<< "$e")\` | $(cell <<< "$v") | $r |"$'\n'
  done <<< "$rows"
done
if [[ -n "$TH" ]]; then
  echo "#### Thresholds"
  echo
  echo "| Runner | Métrica | Threshold | Valor | Resultado |"
  echo "|---|---|---|---|---|"
  printf '%s' "$TH"
  echo
fi

FC=""
for f in "${LOGFILES[@]}"; do
  n=$(basename "${f%.log}")
  while IFS= read -r c; do
    [[ -n "$c" ]] && FC+="- Runner $n: $(cell <<< "$c")"$'\n'
  done <<< "$(block "$f" | failed_checks)"
done
if [[ -n "$FC" ]]; then
  echo "#### Checks fallidos"
  echo
  printf '%s' "$FC"
  echo
fi

for f in "${LOGFILES[@]}"; do
  n=$(basename "${f%.log}")
  pod=$(cat "${f%.log}.pod" 2>/dev/null)
  b=$(block "$f")
  [[ -z "$b" ]] && b=$(clean "$f" | tail -n 60)
  echo "<details><summary>Resumen completo · runner $n${pod:+ (${pod})}</summary>"
  echo
  echo '```text'
  sed 's/```/` ` `/g' <<< "$b"
  echo '```'
  echo
  echo "</details>"
  echo
done
