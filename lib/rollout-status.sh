#!/usr/bin/env bash
RS_TAGS=""
RS_ROWS="$RUNNER_TEMP/rollout-timeline.md"
: > "$RS_ROWS"
RS_LAST=""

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

rs_degraded() {
  local ns="$1" ro="$2"
  echo "Motivo: $(kubectl -n "$ns" get rollout "$ro" -o jsonpath='{.status.message}' 2>/dev/null)"
  kubectl -n "$ns" get analysisrun -l rollouts-pod-template-hash --sort-by=.metadata.creationTimestamp 2>/dev/null | tail -3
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
