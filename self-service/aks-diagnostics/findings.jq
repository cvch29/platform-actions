($ev[0]) as $ev | ($ro[0]) as $ro |
(if (.items | length) == 0 then ["No hay pods con app.kubernetes.io/name=\($n) en \($ns): revisa que el Rollout exista y que el servicio esté desplegado"] else [] end)
+ [.items[] as $p | ((($p.status.initContainerStatuses // []) + ($p.status.containerStatuses // []))[]) as $c | "\($p.metadata.name)/\($c.name)" as $id | ($c.state.waiting.reason // "") as $w |
    if ($w == "ImagePullBackOff" or $w == "ErrImagePull" or $w == "InvalidImageName") then "\($id): no se puede descargar \($c.image): el tag no existe en el ACR o el cluster no tiene AcrPull sobre ese registro"
    elif $w == "CrashLoopBackOff" then "\($id): el contenedor se cae al arrancar (última terminación \($c.lastState.terminated.reason // "?")/exit \($c.lastState.terminated.exitCode // "?"), \($c.restartCount) reinicios\(if ($c.lastState.terminated.reason // "") == "OOMKilled" then ", supera resources.limits.memory" else "" end)): revisa los logs con include-logs"
    elif $w == "CreateContainerConfigError" then "\($id): falta un ConfigMap o Secret referenciado: \($c.state.waiting.message // "" | .[0:200])"
    elif $w == "ContainerCreating" and (($p.metadata.creationTimestamp | fromdateiso8601) < (now - 300)) then "\($id): lleva más de 5 min en ContainerCreating: suele ser el montaje de secretos (CSI Key Vault)"
    elif ($c.lastState.terminated.reason // "") == "OOMKilled" then "\($id): OOMKilled: el contenedor superó resources.limits.memory"
    elif ($c.state.running and ($c.ready | not)) then "\($id): está corriendo pero no pasa la readiness probe"
    else empty end]
+ [.items[] | select(.status.phase == "Pending" and ((.status.containerStatuses // []) | length) == 0) | "\(.metadata.name): Pending sin contenedores creados (sin nodo disponible o volúmenes sin montar)"]
+ [$ev.items[] | select(.type == "Warning" and ((.involvedObject.name // "") | startswith($n))) | (.reason as $r | .message // "" | if ($r | test("Mount")) and length > 400 then "…" + .[-400:] else .[0:200] end) as $m |
    if .reason == "FailedScheduling" then "Sin nodo disponible: \($m)"
    elif .reason == "FailedMount" then "Falla el montaje de volúmenes (CSI Key Vault o identidad federada): \($m)"
    elif .reason == "Unhealthy" then "Probe fallida: \($m)"
    elif .reason == "FailedCreate" then "No se pudo crear el pod (cuota, política o service account): \($m)"
    elif .reason == "BackOff" then "Reinicios en backoff: \($m)"
    else empty end]
+ (if ($ro.status.phase // "") == "Degraded" then ["Rollout Degraded: \($ro.status.message // "sin mensaje")"] elif ($ro.status.abort // false) then ["Rollout abortado: \($ro.status.message // "sin mensaje")"] else [] end)
| unique | .[]
