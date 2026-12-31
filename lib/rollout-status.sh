#!/usr/bin/env bash
RS_TAGS=""
RS_ROWS="$RUNNER_TEMP/rollout-timeline.md"
: > "$RS_ROWS"
RS_LAST=""
RS_NEW_RS=""
RS_LOG="$RUNNER_TEMP/rollout-new-pod.log"
: > "$RS_LOG"
RS_START=$(date +%s)
RS_RETRIED=""
RS_GRACE=0

rs_tag_of() {
  local ns="$1" h="$2" img
  [[ -n "$h" && "$h" != "-" ]] || { RS_TAG="-"; return; }
  if [[ "$RS_TAGS" != *" $h="* ]]; then
    img=$(kubectl -n "$ns" get rs -l "rollouts-pod-template-hash=$h" -o jsonpath='{.items[0].spec.template.spec.containers[0].image}' 2>/dev/null)
    [[ -n "$img" ]] || { RS_TAG="?"; return; }
    RS_TAGS="$RS_TAGS $h=${img##*:} "
  fi
  img="${RS_TAGS#* $h=}"
  RS_TAG="${img%% *}"
}

rs_secs() {
  case "$1" in
    *h) echo $(( ${1%h} * 3600 )) ;;
    *m) echo $(( ${1%m} * 60 )) ;;
    *s) echo "${1%s}" ;;
    ''|*[!0-9]*) echo 0 ;;
    *) echo "$1" ;;
  esac
}

rs_new_pods() {
  local ns="$1" ro="$2" h="$3" pj total ready restarts reasons pod
  pj=$(kubectl -n "$ns" get pods -l "rollouts-pod-template-hash=$h" -o json 2>/dev/null) || return 0
  IFS=$'\t' read -r total ready restarts reasons pod <<<"$(jq -r '
    [.items[]] as $p |
    [ ($p | length),
      ([$p[] | select(any(.status.conditions[]?; .type == "Ready" and .status == "True"))] | length),
      ([$p[].status.containerStatuses[]?.restartCount] | add // 0),
      ([ ($p[] | select(.status.phase == "Pending") | .status.conditions[]? | select(.status == "False") | .reason // empty),
         ($p[].status.containerStatuses[]? | .state.waiting.reason // (if .ready then empty else (.lastState.terminated.reason // "sin Ready") end)) ]
        | unique | join(",") | if . == "" then "-" else . end),
      ($p[0].metadata.name // "-")
    ] | @tsv' <<<"$pj")"
  (( total > 0 )) || return 0
  RS_NEW_RS="$ro-$h"
  NEWPODS="$total ($ready/$total listos"
  [[ "$reasons" == "-" ]] || NEWPODS="$NEWPODS, $reasons"
  (( restarts == 0 )) || NEWPODS="$NEWPODS, $restarts reinicios"
  NEWPODS="$NEWPODS)"
  if (( ready < total )) && [[ "$pod" != "-" ]]; then
    {
      echo "Pod $pod"
      kubectl -n "$ns" logs "$pod" --all-containers --tail=40 2>/dev/null
      (( restarts == 0 )) || { echo "--- ejecución anterior ---"; kubectl -n "$ns" logs "$pod" --all-containers --previous --tail=40 2>/dev/null; }
    } > "$RS_LOG.tmp"
    [[ $(wc -l < "$RS_LOG.tmp") -le 1 ]] || mv "$RS_LOG.tmp" "$RS_LOG"
  fi
}

rs_rollout() {
  local ns="$1" ro="$2" tag="$3" extra="${4:-}" rj step total stepdesc cw sw stable canary an_name pause_start pause_dur strategy observed st_tag ca_tag left metrics row
  rj=$(kubectl -n "$ns" get rollout "$ro" -o json 2>/dev/null) || return 1
  IFS=$'\t' read -r PHASE step total stepdesc cw sw stable canary NEWPODS AN_STATUS an_name pause_start pause_dur strategy observed <<<"$(jq -r '
    (.status.currentStepIndex // 0) as $i | (.spec.strategy.canary.steps // []) as $st |
    [ (.status.phase // "-"), $i, ($st | length),
      ($st[$i] // {} | if .setWeight then "setWeight \(.setWeight)" elif .pause then "pause \(.pause.duration // "manual")" elif .analysis then "analysis" else "-" end),
      (.status.canary.weights.canary.weight // ([$st[:$i][] | .setWeight? // empty] | last) // 0),
      (.status.canary.weights.stable.weight // (100 - (([$st[:$i][] | .setWeight? // empty] | last) // 0))),
      (.status.stableRS // "-"), (.status.currentPodHash // "-"), (.status.updatedReplicas // 0),
      (.status.canary.currentStepAnalysisRunStatus.status // .status.canary.currentBackgroundAnalysisRunStatus.status // "-"),
      (.status.canary.currentStepAnalysisRunStatus.name // .status.canary.currentBackgroundAnalysisRunStatus.name // "-"),
      (.status.pauseConditions[0].startTime // "-"), ($st[$i].pause.duration // "-"),
      (if .spec.strategy.blueGreen then "blueGreen" else "canary" end),
      ((.status.observedGeneration // "") | tostring) == ((.metadata.generation // 0) | tostring)
    ] | @tsv' <<<"$rj")"
  IMG=$(jq -r '.spec.template.spec.containers[0].image // ""' <<<"$rj")
  rs_tag_of "$ns" "$stable"; st_tag="$RS_TAG"
  rs_tag_of "$ns" "$canary"; ca_tag="$RS_TAG"
  if [[ "$observed" != "true" ]]; then
    PHASE="Pending"
  elif [[ "$PHASE" == "Healthy" && ( "$stable" != "$canary" || "$st_tag" != "$tag" ) ]]; then
    PHASE="Progressing"
  fi
  if [[ "$strategy" == "blueGreen" ]]; then
    STEPTXT="blue-green"; TRAF="activo ${st_tag}"; TRAF_C="preview ${ca_tag}"
  elif [[ "$stable" == "$canary" ]]; then
    STEPTXT="completo"; TRAF="100% ${st_tag}"; TRAF_C="-"
  else
    STEPTXT="$(( step < total ? step + 1 : total ))/${total} ${stepdesc}"; TRAF="${sw}% ${st_tag}"; TRAF_C="${cw}% ${ca_tag}"
  fi
  if [[ "$canary" != "-" && "$canary" != "$stable" ]]; then
    rs_new_pods "$ns" "$ro" "$canary"
    [[ "$strategy" != "canary" ]] || (( total > 0 )) || STEPTXT="sin pasos canary"
  fi
  PAUSA="-"
  if [[ "$pause_start" != "-" ]]; then
    if [[ "$pause_dur" == "-" ]]; then
      PAUSA="manual: kubectl argo rollouts promote $ro -n $ns"
    else
      left=$(( $(rs_secs "$pause_dur") - ( $(date +%s) - $(date -d "$pause_start" +%s 2>/dev/null || date +%s) ) ))
      PAUSA="quedan $(( left > 0 ? left : 0 ))s de $pause_dur"
    fi
  fi
  metrics=""
  if [[ "$an_name" != "-" ]]; then
    metrics=$(kubectl -n "$ns" get analysisrun "$an_name" -o json 2>/dev/null \
      | jq -r '[.status.metricResults[]? | "\(.name)=\(.measurements[-1].value // "-") \(.phase)"] | join(", ")' 2>/dev/null)
  fi
  [[ "$PHASE" != "Pending" ]] || STEPTXT="esperando que Argo Rollouts procese el cambio"
  DETAIL=" | paso $STEPTXT | stable $TRAF | canary $TRAF_C | pods nuevos $NEWPODS | pausa $PAUSA | análisis $AN_STATUS${metrics:+ ($metrics)}"
  row="| $STEPTXT | $TRAF | $TRAF_C | $NEWPODS | ${PAUSA%%:*} | $AN_STATUS |${extra:+ $extra |}"
  if [[ "$row" != "$RS_LAST" ]]; then echo "| $(date +%T) $row" >> "$RS_ROWS"; RS_LAST="$row"; fi
  return 0
}

rs_retry_aborted() {
  local ns="$1" ro="$2" tag="$3" abort at img
  [[ -z "$RS_RETRIED" ]] || return 1
  IFS=$'\t' read -r abort at img <<<"$(kubectl -n "$ns" get rollout "$ro" -o json 2>/dev/null \
    | jq -r '[(.status.abort // false), (.status.abortedAt // "-"), (.spec.template.spec.containers[0].image // "-")] | @tsv')"
  [[ "$abort" == "true" ]] || return 1
  [[ "$img" == *":$tag" || "$img" == *":$tag@"* ]] || return 1
  [[ "$at" == "-" ]] || (( $(date -d "$at" +%s 2>/dev/null || echo 0) < RS_START )) || return 1
  printf '\033[36m[INFO]\033[0m %s\n' "El Rollout quedó abortado por un intento anterior con $tag: se reintenta"
  kubectl -n "$ns" patch rollout "$ro" --subresource=status --type merge -p '{"status":{"abort":false}}' || return 1
  RS_RETRIED=1
  RS_GRACE=$(( $(date +%s) + 45 ))
}

rs_degraded() {
  local ns="$1" ro="$2"
  echo "Motivo: $(kubectl -n "$ns" get rollout "$ro" -o jsonpath='{.status.message}' 2>/dev/null)"
  kubectl -n "$ns" get analysisrun -l rollouts-pod-template-hash --sort-by=.metadata.creationTimestamp 2>/dev/null | tail -3
  if [[ -n "$RS_NEW_RS" ]]; then
    echo "Eventos de los pods nuevos ($RS_NEW_RS):"
    kubectl -n "$ns" get events --sort-by=.lastTimestamp 2>/dev/null | grep "$RS_NEW_RS" | tail -15
  fi
  if [[ -s "$RS_LOG" ]]; then
    echo "Últimos logs del pod nuevo:"
    cat "$RS_LOG"
  fi
  echo "Pods actuales:"
  kubectl -n "$ns" get pods -l "app.kubernetes.io/name=$ro" -o wide 2>/dev/null
}

rs_summary() {
  local title="$1" extra="${2:-}"
  [[ -s "$RS_ROWS" ]] || return 0
  {
    echo "#### $title"
    echo
    echo "| Hora | Paso | Stable | Canary | Pods nuevos | Pausa | Análisis |${extra:+ $extra |}"
    echo "|---|---|---|---|---|---|---|${extra:+---|}"
    cat "$RS_ROWS"
  } >> "$GITHUB_STEP_SUMMARY"
}
