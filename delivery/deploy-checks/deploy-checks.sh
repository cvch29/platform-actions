#!/usr/bin/env bash
set -uo pipefail

: "${NS:?}" "${SVC:?}" "${ENVIRONMENT:?}"
TAG="${TAG:-}"
ARGOCD_NS="${ARGOCD_NS:-argocd}"
WINDOW="${WINDOW:-15}"
FAIL_ON_ERROR="${FAIL_ON_ERROR:-true}"
READY_PATH="${READY_PATH:-}"
LIVE_PATH="${LIVE_PATH:-}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
OUTPUT="${GITHUB_OUTPUT:-/dev/null}"

SEL="app.kubernetes.io/name=$SVC"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
PODS_MD="$TMP/pods"; EVENTS_MD="$TMP/events"
: > "$PODS_MD"; : > "$EVENTS_MD"
ERRORS=0; WARNS=0

k() { kubectl -n "$NS" "$@" 2>/dev/null; }
clean() { tr '\n|`' '  '"'" | sed 's/  */ /g; s/^ //; s/ $//'; }

row() {
  local st="$1" check="$2" detail
  detail=$(printf '%s' "$3" | tr '\n|' '  ')
  case "$st" in
    warn) WARNS=$((WARNS + 1)); echo "::warning title=deploy-checks · $check::$(printf '%s' "$detail" | tr -d '`')" ;;
    fail) ERRORS=$((ERRORS + 1)); echo "::error title=deploy-checks · $check::$(printf '%s' "$detail" | tr -d '`')" ;;
  esac
  printf '%-22s %-10s %s\n' "$check" "$st" "$detail"
}

KIND=""; WL="$TMP/workload.json"
if k get rollout "$SVC" -o json > "$WL"; then
  KIND=Rollout
elif k get deployment "$SVC" -o json > "$WL"; then
  KIND=Deployment
fi

CURH=""; STABLEH=""; WIMG=""
if [[ -n "$KIND" ]]; then
  read -r CURH STABLEH WIMG <<<"$(jq -r '[(.status.currentPodHash // "-"), (.status.stableRS // "-"), .spec.template.spec.containers[0].image] | @tsv' "$WL")"
fi
PJ="$TMP/pods.json"
k get pods -l "$SEL" -o json > "$PJ" || echo '{"items":[]}' > "$PJ"
jq -r --arg kind "$KIND" --arg cur "$CURH" --arg stable "$STABLEH" --arg img "$WIMG" '.items[]
  | (.metadata.labels["rollouts-pod-template-hash"] // "") as $h
  | (if $kind == "Rollout" then
      (if $h == $cur and $h == $stable then "estable" elif $h == $cur then "canary" elif $h == $stable then "estable" else "anterior" end)
    else (if .spec.containers[0].image == $img then "actual" else "anterior" end) end) as $role
  | (if $kind == "Rollout" then ($h == $cur) else (.spec.containers[0].image == $img) end) as $current
  | [
  .metadata.name,
  (.status.phase // "-"),
  "\([.status.containerStatuses[]? | select(.ready)] | length)/\(.spec.containers | length)",
  ([.status.containerStatuses[]?.restartCount] | add // 0),
  ([.status.containerStatuses[]? | .state.waiting.reason // empty] | first // "-"),
  ([.status.containerStatuses[]? | .lastState.terminated.reason // empty] | first // "-"),
  (.spec.containers[0].image | split("/") | last),
  (.spec.nodeName // "-"),
  (((now - (.metadata.creationTimestamp | fromdateiso8601)) / 60) | floor),
  $role,
  (if $current then 1 else 0 end),
  ({"canary": 0, "estable": 1, "actual": 1, "anterior": 2}[$role])
] | @tsv' "$PJ" | sort -t $'\t' -k12,12n -k1,1 > "$TMP/pods.tsv"
NEWREADY=$(awk -F'\t' '$11 == 1 && $2 == "Running" {split($3, r, "/"); if (r[1] == r[2]) n++} END {print n + 0}' "$TMP/pods.tsv")
OLDPODS=$(awk -F'\t' '$10 == "anterior" {n++} END {print n + 0}' "$TMP/pods.tsv")

FIRST=false; READY=0
if [[ -z "$KIND" ]]; then
  row fail "Workload" "No existe un Rollout ni un Deployment \`$SVC\` en \`$NS\`"
else
  if [[ "$KIND" == Rollout ]]; then
    read -r REVISION PHASE DESIRED READY IMG STEP STEPS MSG <<<"$(jq -r '[
      (.metadata.annotations["rollout.argoproj.io/revision"] // "1"),
      (.status.phase // "Unknown"),
      (.spec.replicas // 1), (.status.readyReplicas // 0),
      .spec.template.spec.containers[0].image,
      (.status.currentStepIndex // "-"), ((.spec.strategy.canary.steps // []) | length),
      ((.status.message // "-") | gsub("\\s+"; "_"))] | @tsv' "$WL")"
  else
    read -r REVISION PHASE DESIRED READY IMG STEP STEPS MSG <<<"$(jq -r '[
      (.metadata.annotations["deployment.kubernetes.io/revision"] // "1"),
      (if ((.status.conditions // []) | map(select(.type == "Available" and .status == "True")) | length) > 0 then "Healthy" else "Progressing" end),
      (.spec.replicas // 1), (.status.readyReplicas // 0),
      .spec.template.spec.containers[0].image, "-", 0, "-"] | @tsv' "$WL")"
  fi
  [[ "$REVISION" == "1" ]] && FIRST=true
  CUR_TAG="${IMG##*:}"
  READY="$NEWREADY"
  D="$KIND \`$PHASE\`, $READY/$DESIRED réplicas de la revisión actual listas, imagen \`${IMG##*/}\`, revisión $REVISION"
  [[ "$KIND" == Rollout && "$STEPS" != "0" ]] && D="$D, paso $STEP/$STEPS"
  (( OLDPODS > 0 )) && D="$D. $OLDPODS pod(s) de la revisión anterior todavía activos: Argo Rollouts o Kubernetes los bajan solos"
  if [[ "$READY" == "0" ]]; then
    row fail "Workload" "$D. Ninguna réplica lista"
  elif [[ -n "$TAG" && "$CUR_TAG" != "$TAG" ]]; then
    row fail "Workload" "$D. Se esperaba el tag \`$TAG\`: el despliegue volvió a la versión anterior o no terminó"
  elif [[ "$PHASE" == "Degraded" ]]; then
    row fail "Workload" "$D. ${MSG//_/ }"
  elif [[ "$PHASE" != "Healthy" || "$READY" -lt "$DESIRED" ]]; then
    row warn "Workload" "$D"
  else
    row ok "Workload" "$D"
  fi

  jq -r '.spec.template.spec.containers[0] | [
    (.resources.requests.cpu // "-"), (.resources.requests.memory // "-"), (.resources.limits.memory // "-"),
    (if .startupProbe then "\(.startupProbe.initialDelaySeconds // 0)+\(.startupProbe.periodSeconds // 10)x\(.startupProbe.failureThreshold // 3)" else "-" end),
    (if .readinessProbe then "si" else "no" end), (if .livenessProbe then "si" else "no" end)] | @tsv' "$WL" > "$TMP/res"
  read -r RCPU RMEM LMEM SP RP LP < "$TMP/res"
  D="requests cpu \`$RCPU\` memoria \`$RMEM\`, límite memoria \`$LMEM\`"
  if [[ "$RCPU" == "-" || "$RMEM" == "-" || "$LMEM" == "-" ]]; then row warn "Recursos" "$D: faltan requests o límite de memoria"; else row ok "Recursos" "$D"; fi
  if [[ "$SP" != "-" ]]; then
    IFS='+x' read -r SD SPER SFT <<<"$SP"
    SPD="startup hasta $(( SD + SPER * SFT )) s (${SD} s + ${SFT} intentos cada ${SPER} s)"
  else
    SPD="sin startup"
  fi
  D="$SPD, readiness $RP, liveness $LP"
  if [[ "$RP" != "si" || "$LP" != "si" ]]; then row warn "Probes" "$D"; else row ok "Probes" "$D"; fi

  if [[ -n "$READY_PATH$LIVE_PATH" ]]; then
    read -r PRP PLP <<<"$(jq -r '.spec.template.spec.containers[0] | [(.readinessProbe.httpGet.path // "-"), (.livenessProbe.httpGet.path // "-")] | @tsv' "$WL")"
    norm() { local p="${1%%\?*}"; while [[ "$p" == */ && "$p" != / ]]; do p="${p%/}"; done; printf '%s' "$p"; }
    DIFF=""; SAME=""
    for pair in "readiness|$READY_PATH|$PRP" "liveness|$LIVE_PATH|$PLP"; do
      IFS='|' read -r NAME WANT GOT <<<"$pair"
      [[ -z "$WANT" || "$GOT" == "-" ]] && continue
      if [[ "$(norm "$GOT")" == "$(norm "$WANT")" ]]; then
        SAME="${SAME:+$SAME, }$NAME \`$GOT\`"
      else
        DIFF="${DIFF:+$DIFF; }$NAME del chart \`$GOT\`, el servicio expone \`$WANT\`"
      fi
    done
    if [[ -n "$DIFF" ]]; then
      row warn "Rutas de probes" "$DIFF. Corrige health.readiness o health.liveness en los values del chart: con una ruta que no existe, Kubernetes reinicia o saca de servicio los pods"
    elif [[ -n "$SAME" ]]; then
      row ok "Rutas de probes" "Coinciden con el perfil del servicio: $SAME"
    fi
  fi
fi

TOTAL=0; PREADY=0; RESTARTS=0; BAD=""; OOM=""; NOTREADY=""
while IFS=$'\t' read -r P PH CR RS WR LT IM ND AGE ROLE CURR ORD; do
  [[ -z "$P" ]] && continue
  TOTAL=$((TOTAL + 1)); RESTARTS=$((RESTARTS + RS))
  if [[ "$PH" == Running && "${CR%%/*}" == "${CR##*/}" ]]; then PREADY=$((PREADY + 1)); else NOTREADY="$NOTREADY $P"; fi
  case "$WR" in CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError|CreateContainerError|InvalidImageName) BAD="$BAD $P($WR)" ;; esac
  [[ "$LT" == OOMKilled ]] && OOM="$OOM $P"
  case "$ROLE" in canary) RL="**canary**" ;; anterior) RL="anterior (bajando)" ;; *) RL="$ROLE" ;; esac
  printf '| `%s` | %s | %s | %s | %s | %s | `%s` | %s | %s min |\n' "$P" "$RL" "$PH" "$CR" "$RS" "$([[ "$WR" != "-" ]] && echo "$WR" || echo "$LT")" "$IM" "$ND" "$AGE" >> "$PODS_MD"
done < "$TMP/pods.tsv"
NODES=$(awk -F'\t' '$2 == "Running" && $10 != "anterior" {print $8}' "$TMP/pods.tsv" | sort -u | grep -c . || true)
LIVE=$(awk -F'\t' '$2 == "Running" && $10 != "anterior" {split($3, r, "/"); if (r[1] == r[2]) n++} END {print n + 0}' "$TMP/pods.tsv")
ROLES=$(awk -F'\t' '{c[$10]++} END {for (r in c) printf "%s%d %s", (n++ ? ", " : ""), c[r], r}' "$TMP/pods.tsv")

D="$PREADY/$TOTAL pods Running y Ready${ROLES:+ ($ROLES)}, $RESTARTS reinicios"
if (( TOTAL == 0 )); then
  row fail "Pods" "No hay pods con \`$SEL\`"
elif [[ -n "$BAD" ]]; then
  row fail "Pods" "$D. Con error:$BAD"
elif (( PREADY == 0 )); then
  row fail "Pods" "$D. Ningún pod listo"
elif [[ -n "$OOM" ]]; then
  row warn "Pods" "$D. OOMKilled:$OOM. Sube resources.limits.memory o revisa el heap"
elif [[ -n "$NOTREADY" || "$RESTARTS" -gt 0 ]]; then
  row warn "Pods" "$D.${NOTREADY:+ Sin Ready:$NOTREADY}"
else
  row ok "Pods" "$D"
fi
if (( LIVE > 1 && NODES == 1 )); then
  row warn "Distribución" "Los $LIVE pods activos están en un solo nodo: una caída del nodo deja el servicio sin réplicas"
elif (( LIVE > 0 )); then
  row ok "Distribución" "$LIVE pod(s) activos en $NODES nodo(s)"
fi

if k get service "$SVC" -o name >/dev/null; then
  EPR=$(k get endpointslices -l "kubernetes.io/service-name=$SVC" -o json | jq '[.items[].endpoints[]? | select(.conditions.ready == true)] | length')
  EPR="${EPR:-0}"
  PORTS=$(k get service "$SVC" -o jsonpath='{range .spec.ports[*]}{.port}/{.name} {end}' | sed 's/ *$//')
  if (( EPR == 0 )); then row fail "Service" "\`$SVC\` sin endpoints listos: el tráfico no llega a ningún pod"
  else row ok "Service" "\`$SVC\` ($PORTS) con $EPR endpoint(s) listos"; fi
  k get service "$SVC-canary" -o name >/dev/null && row info "Service canary" "\`$SVC-canary\` existe (lo usa Argo Rollouts durante el canary)"
else
  row fail "Service" "No existe el Service \`$SVC\`"
fi

IJ="$TMP/ing.json"
k get ingress -o json > "$IJ" || echo '{"items":[]}' > "$IJ"
jq -r --arg s "$SVC" '.items[] | select(.metadata.name == $s or (.metadata.name | startswith($s + "-"))) | [
  .metadata.name,
  ([.spec.rules[]?.host // empty] | join(",") | if . == "" then "-" else . end),
  ([.status.loadBalancer.ingress[]? | .ip // .hostname] | join(",") | if . == "" then "-" else . end),
  (.metadata.annotations["nginx.ingress.kubernetes.io/canary"] // "false"),
  (.metadata.annotations["nginx.ingress.kubernetes.io/canary-weight"] // "-")] | @tsv' "$IJ" > "$TMP/ing.tsv"
if [[ ! -s "$TMP/ing.tsv" ]]; then
  if k get virtualservice "$SVC" -o name >/dev/null; then row info "Ingress" "Sin Ingress: el tráfico entra por el VirtualService \`$SVC\` (Istio)"
  else row info "Ingress" "Sin Ingress: el servicio solo es accesible dentro del clúster"; fi
else
  while IFS=$'\t' read -r IN HOST ADDR CAN W; do
    if [[ "$CAN" == "true" ]]; then
      row info "Ingress canary" "\`$IN\` peso ${W}% (Argo Rollouts lo nombra \`<rollout>-<ingress>-canary\`)"
    elif [[ "$ADDR" == "-" ]]; then
      row warn "Ingress" "\`$IN\` host \`$HOST\` sin dirección asignada: revisa el ingress controller y la ingressClassName"
    else
      row ok "Ingress" "\`$IN\` host \`$HOST\` → $ADDR"
    fi
  done < "$TMP/ing.tsv"
fi

if k get configmap "$SVC-config" -o name >/dev/null; then
  N=$(k get configmap "$SVC-config" -o json | jq '.data // {} | length')
  row ok "Config" "ConfigMap \`$SVC-config\` con $N variable(s)"
else
  row info "Config" "Sin ConfigMap \`$SVC-config\` (el servicio no declara config)"
fi

SJ="$TMP/spc.json"
SPC_READ=true
k get secretproviderclass -o json > "$SJ" || { SPC_READ=false; echo '{"items":[]}' > "$SJ"; }
k get secretproviderclasspodstatus -o json > "$TMP/spcps.json" || echo '{"items":[]}' > "$TMP/spcps.json"
jq -r '.items[].metadata.name' "$PJ" > "$TMP/podnames"
SPCS=$(jq -r --arg s "$SVC" '.items[] | select(.metadata.name == $s or .metadata.name == ($s + "-hv")) | .metadata.name' "$SJ")
WLSPC=$(jq -r '[.spec.template.spec.volumes[]?.csi.volumeAttributes.secretProviderClass // empty] | join(", ")' "$WL" 2>/dev/null)
if [[ "$SPC_READ" != true ]]; then
  row warn "Secretos" "No se pudo leer SecretProviderClass en \`$NS\` (permiso del deployer sobre secrets-store.csi.x-k8s.io)${WLSPC:+; el pod usa: $WLSPC}. Revisa los eventos FailedMount"
elif [[ -z "$SPCS" && -n "$WLSPC" ]]; then
  row fail "Secretos" "El pod usa $WLSPC y no existe en \`$NS\`: el chart no lo creó o se borró"
elif [[ -z "$SPCS" ]]; then
  row info "Secretos" "El servicio no monta secretos (sin SecretProviderClass)"
fi
for SPC in $SPCS; do
  PROV=$(jq -r --arg n "$SPC" '.items[] | select(.metadata.name == $n) | .spec.provider' "$SJ")
  MOUNTED=$(jq -r --rawfile pods "$TMP/podnames" --arg n "$SPC" '[.items[] | select(.status.secretProviderClassName == $n and .status.mounted == true and (.status.podName as $p | $pods | split("\n") | index($p)))] | length' "$TMP/spcps.json")
  NEED=$(( PREADY > 0 ? PREADY : 1 ))
  if (( ${MOUNTED:-0} < NEED )); then
    row fail "Montaje $SPC" "$PROV: montado en ${MOUNTED:-0} de $TOTAL pod(s). Revisa los eventos FailedMount"
  else
    row ok "Montaje $SPC" "$PROV: montado en ${MOUNTED:-0} pod(s)"
  fi
  jq -r --arg n "$SPC" '.items[] | select(.metadata.name == $n) | .spec.secretObjects[]? | "\(.secretName)\t\([.data[]?.key] | join(","))"' "$SJ" > "$TMP/so.tsv"
  while IFS=$'\t' read -r SN KEYS; do
    [[ -z "$SN" ]] && continue
    if ! k get secret "$SN" -o json > "$TMP/secret.json"; then
      row fail "Secret $SN" "No existe: el CSI driver no lo sincronizó (el montaje falló o no hay pods con el volumen)"
      continue
    fi
    STATE=$(jq -r --arg keys "$KEYS" '(.data // {}) as $d | ($keys | split(",") | map(select(. != ""))) as $ks |
      [$ks[] | select(($d[.] // "") == "")] as $missing |
      "\($ks | length)\t\($missing | join(","))"' "$TMP/secret.json")
    IFS=$'\t' read -r NK MISSING <<<"$STATE"
    if [[ -n "$MISSING" ]]; then
      row fail "Secret $SN" "$NK clave(s) esperadas; vacías o ausentes: $MISSING"
    else
      row ok "Secret $SN" "$NK clave(s) con valor: ${KEYS//,/, } (no se muestran valores)"
    fi
  done < "$TMP/so.tsv"
  if [[ "$PROV" == azure ]]; then
    CID=$(jq -r --arg n "$SPC" '.items[] | select(.metadata.name == $n) | .spec.parameters.clientID // ""' "$SJ")
    SACID=$(k get serviceaccount "$SVC" -o jsonpath='{.metadata.annotations.azure\.workload\.identity/client-id}')
    USE=$(jq -r '.spec.template.metadata.labels["azure.workload.identity/use"] // "false"' "$WL" 2>/dev/null)
    if [[ "$SACID" != "$CID" ]]; then
      row fail "Workload identity" "ServiceAccount \`$SVC\` con client-id \`${SACID:--}\` distinto del SecretProviderClass \`$CID\`"
    elif [[ "$USE" != "true" ]]; then
      row warn "Workload identity" "El pod no tiene la etiqueta azure.workload.identity/use=true"
    else
      row ok "Workload identity" "ServiceAccount \`$SVC\` con client-id \`$CID\`"
    fi
  fi
done

if k get hpa "$SVC" -o json > "$TMP/hpa.json"; then
  read -r MIN MAX CURR UNK INACTIVE <<<"$(jq -r '(.status.currentMetrics // []) as $m | [(.spec.minReplicas // 1), .spec.maxReplicas, (.status.currentReplicas // 0),
    (if ($m | length) == 0 then 1 else ([$m[] | select(.type == "Resource" and .resource.current.averageUtilization == null and .resource.current.averageValue == null)] | length) end),
    ([.status.conditions[]? | select(.type == "ScalingActive" and .status == "False") | .reason] | first // "-")] | @tsv' "$TMP/hpa.json")"
  CPU=$(jq -r '[.status.currentMetrics[]? | select(.resource.name == "cpu") | .resource.current.averageUtilization] | first // "?"' "$TMP/hpa.json")
  D="$CURR réplicas (mín $MIN, máx $MAX), CPU ${CPU}%"
  if [[ "$INACTIVE" != "-" || "$UNK" != "0" ]]; then row warn "HPA" "$D. Sin métricas$([[ "$INACTIVE" != "-" ]] && echo " ($INACTIVE)"): revisa metrics-server y resources.requests"
  else row ok "HPA" "$D"; fi
else
  row info "HPA" "Sin HPA: réplicas fijas"
fi

if k get pdb "$SVC" -o json > "$TMP/pdb.json"; then
  read -r ALLOWED HEALTHY WANT <<<"$(jq -r '[(.status.disruptionsAllowed // 0), (.status.currentHealthy // 0), (.status.desiredHealthy // 0)] | @tsv' "$TMP/pdb.json")"
  D="$HEALTHY sanos de $WANT requeridos, $ALLOWED interrupción(es) permitida(s)"
  if (( ALLOWED == 0 )); then row warn "PDB" "$D: bloquea el drenado de nodos (upgrade del AKS). Usa 2 réplicas o más"
  else row ok "PDB" "$D"; fi
fi

if k get networkpolicy "$SVC" -o name >/dev/null; then
  row ok "NetworkPolicy" "\`$SVC\` aplicada"
else
  row info "NetworkPolicy" "Sin NetworkPolicy del servicio"
fi

PSA=$(kubectl get namespace "$NS" -o jsonpath='{.metadata.labels.pod-security\.kubernetes\.io/enforce}' 2>/dev/null)
if [[ "$PSA" == restricted ]]; then row ok "Namespace" "\`$NS\` con Pod Security \`restricted\`"
else row warn "Namespace" "\`$NS\` con Pod Security \`${PSA:-sin etiqueta}\` (se espera restricted)"; fi

if k get resourcequota -o json > "$TMP/quota.json"; then
  jq -r '.items[] | .status as $s | ($s.hard // {}) | to_entries[] | select(.key | test("^(requests|limits)\\.(cpu|memory)$|^pods$")) |
    .key as $r | .value as $h | ($s.used[$r] // "0") as $u |
    def q: if test("m$") then (.[:-1] | tonumber / 1000) elif test("Ki$") then (.[:-2] | tonumber * 1024)
      elif test("Mi$") then (.[:-2] | tonumber * 1048576) elif test("Gi$") then (.[:-2] | tonumber * 1073741824)
      else tonumber end;
    (($u | q) * 100 / ($h | q) | floor) as $p | "\($r)\t\($u)\t\($h)\t\($p)"' "$TMP/quota.json" > "$TMP/quota.tsv" 2>/dev/null || : > "$TMP/quota.tsv"
  if [[ -s "$TMP/quota.tsv" ]]; then
    HIGH=$(awk -F'\t' '$4 >= 90 {printf "%s%s %s/%s (%s%%)", (n++ ? ", " : ""), $1, $2, $3, $4}' "$TMP/quota.tsv")
    ALL=$(awk -F'\t' '{printf "%s%s %s%%", (n++ ? ", " : ""), $1, $4}' "$TMP/quota.tsv")
    if [[ -n "$HIGH" ]]; then row warn "ResourceQuota" "Cerca del límite: $HIGH. El próximo canary o escalado puede quedar Pending"
    else row ok "ResourceQuota" "$ALL"; fi
  fi
fi

if [[ -n "$ARGOCD_NS" ]] && kubectl -n "$ARGOCD_NS" get application "$SVC-$ENVIRONMENT" -o json > "$TMP/app.json" 2>/dev/null; then
  read -r SYNC HEALTH AREV <<<"$(jq -r '[(.status.sync.status // "-"), (.status.health.status // "-"), ((.status.sync.revision // "-")[:7])] | @tsv' "$TMP/app.json")"
  D="Application \`$SVC-$ENVIRONMENT\` $SYNC/$HEALTH (GitOps $AREV)"
  if [[ "$SYNC" == Synced && "$HEALTH" == Healthy ]]; then row ok "Argo CD" "$D"; else row warn "Argo CD" "$D"; fi
fi

EJ="$TMP/events.json"
if k get events -o json > "$EJ"; then
  jq -r --arg s "$SVC" --argjson w "$WINDOW" '[.items[] | select(.type == "Warning")
    | select(.involvedObject.name == $s or (.involvedObject.name | startswith($s + "-")))
    | ((.lastTimestamp // .eventTime // .metadata.creationTimestamp) | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) as $t
    | select($t >= (now - $w * 60))
    | {reason, obj: (.involvedObject.kind + "/" + .involvedObject.name), msg: (.reason as $r | .message | gsub("\\s+"; " ") | if ($r | test("Mount")) then (if length > 400 then "…" + .[-400:] else . end) else .[:180] end), count: (.count // .series.count // 1)}]
    | group_by(.reason + .msg) | map({reason: .[0].reason, obj: .[0].obj, msg: .[0].msg, count: (map(.count) | add)})
    | sort_by(-.count) | .[] | [.reason, .count, .obj, .msg] | @tsv' "$EJ" > "$TMP/ev.tsv" 2>/dev/null || : > "$TMP/ev.tsv"
  NEV=0; NSTART=0; REASONS=""
  while IFS=$'\t' read -r R C O M; do
    [[ -z "$R" ]] && continue
    if [[ "$R" == Unhealthy && "$M" == "Startup probe failed"* ]]; then
      NSTART=$((NSTART + C))
    else
      NEV=$((NEV + C)); [[ ", $REASONS, " == *", $R, "* ]] || REASONS="${REASONS:+$REASONS, }$R"
    fi
    printf '| %s | %s | `%s` | %s |\n' "$R" "$C" "$O" "$(printf '%s' "$M" | clean)" >> "$EVENTS_MD"
  done < "$TMP/ev.tsv"
  D="últimos $WINDOW min: $NEV advertencia(s)${REASONS:+ ($REASONS)}"
  (( NSTART > 0 )) && D="$D, $NSTART fallo(s) de startup probe durante el arranque"
  if (( NEV > 0 )); then row warn "Eventos" "$D"
  elif (( NSTART > 0 )); then row info "Eventos" "$D: normal mientras la app arranca; si molesta, sube health.startupProbe.initialDelaySeconds"
  else row ok "Eventos" "Sin advertencias en los últimos $WINDOW min"; fi
fi

if (( ERRORS > 0 )); then RESULT=fail; HEAD="❌ $ERRORS falla(s), $WARNS advertencia(s)"
elif (( WARNS > 0 )); then RESULT=warn; HEAD="⚠️ Sin fallas, $WARNS advertencia(s)"
else RESULT=ok; HEAD="✅ Todo OK"; fi
if [[ -s "$PODS_MD" ]]; then
  {
    echo "<details open><summary>Pods ($PREADY/$TOTAL listos)</summary>"
    echo
    echo "| Pod | Rol | Fase | Ready | Reinicios | Motivo | Imagen | Nodo | Edad |"
    echo "|---|---|---|---|---|---|---|---|---|"
    cat "$PODS_MD"
    echo
    echo "</details>"
    echo
  } >> "$SUMMARY"
fi

if [[ -s "$EVENTS_MD" ]]; then
  echo "::group::Eventos Warning (últimos $WINDOW min)"
  head -15 "$EVENTS_MD" | sed 's/^| //; s/ |$//; s/ | /  ·  /g; s/`//g'
  echo "::endgroup::"
fi

{
  echo "result=$RESULT"
  echo "first-deploy=$FIRST"
  echo "errors=$ERRORS"
  echo "warnings=$WARNS"
} >> "$OUTPUT"

echo "Resultado: $HEAD"
if (( ERRORS > 0 )) && [[ "$FAIL_ON_ERROR" == true ]]; then exit 1; fi
exit 0
