#!/usr/bin/env bash
set -uo pipefail

RESULT_JSON="$1"
ENGINE_JSON="$2"

esc='gsub("\\|"; "\\|") | gsub("`"; "'"'"'") | gsub("[\r\n]+"; " ")'

duration() {
  local s="$1"
  if (( s >= 60 )); then echo "$((s / 60))m $((s % 60))s"; else echo "${s}s"; fi
}

EXP_NAME=$(jq -r '.spec.experiments[0].name // "-"' "$ENGINE_JSON")
PARAMS=$(jq -r '[.spec.experiments[0].spec.components.env // [] | .[] | "`\(.name)=\(.value // "")`"] | join(" · ")' "$ENGINE_JSON")

jq -r --arg exp "$EXP_NAME" --arg file "$EXP_FILE" --arg svc "$SVC" --arg ns "$NS" \
  --arg dur "$(duration "${ELAPSED:-0}")" --arg params "${PARAMS:--}" '
  def esc: tostring | '"$esc"';
  (.status.experimentStatus // {}) as $e
  | "### Chaos · \($exp) · \($svc): \($e.verdict // "sin verdict")",
    "",
    "| | |",
    "|---|---|",
    "| Experimento | \($exp) (`\($file)`) |",
    "| Servicio | `\($svc)` en `\($ns)` |",
    "| Veredicto | \($e.verdict // "-") |",
    "| Fase | \($e.phase // "-") |",
    "| Probes exitosos | \(if $e.probeSuccessPercentage then "\($e.probeSuccessPercentage)%" else "-" end) |",
    "| Duración | \($dur) |",
    "| Parámetros | \($params) |",
    (if ($e.verdict // "") != "Pass" then
      "| Paso fallido | \(($e.failStep // "-") | esc) |",
      (if ($e.errorOutput.reason // "") != "" then "| Error | \(($e.errorOutput.errorCode // "") | esc) \($e.errorOutput.reason | esc) |" else empty end)
    else empty end),
    "",
    (if ((.status.probeStatuses // []) | length) > 0 then
      "#### Probes",
      "",
      "| Probe | Tipo | Modo | Resultado | Detalle |",
      "|---|---|---|---|---|",
      (.status.probeStatuses[] | "| \(.name | esc) | \(.type // "-") | \(.mode // "-") | \(.status.verdict // "-") | \((.status.description // "") | esc) |"),
      ""
    else empty end),
    (if ((.status.history.targets // []) | length) > 0 then
      "#### Objetivos",
      "",
      "| Recurso | Tipo | Estado |",
      "|---|---|---|",
      (.status.history.targets[] | "| \(.name // "-" | esc) | \(.kind // "-") | \(.chaosStatus // "-") |"),
      ""
    else empty end)
' "$RESULT_JSON"

echo "<details><summary>ChaosResult completo</summary>"
echo
echo '```json'
jq '.status' "$RESULT_JSON" | sed 's/```/` ` `/g'
echo '```'
echo
echo "</details>"
