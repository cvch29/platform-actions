def pr: if . then (if .httpGet then "\(.httpGet.path // "/"):\(.httpGet.port)" elif .tcpSocket then "tcp:\(.tcpSocket.port)" else "exec" end) + " (espera \(.initialDelaySeconds // 0)s, cada \(.periodSeconds // 10)s, \(.failureThreshold // 3) fallos)" else "-" end;
first(.items[]?) | .spec.containers[] |
"\(.name): puertos \([.ports[]?.containerPort] | map(tostring) | join(",") | if . == "" then "-" else . end)",
"  startup \(.startupProbe | pr)", "  readiness \(.readinessProbe | pr)", "  liveness \(.livenessProbe | pr)",
"  requests cpu=\(.resources.requests.cpu // "-") mem=\(.resources.requests.memory // "-") · limits cpu=\(.resources.limits.cpu // "-") mem=\(.resources.limits.memory // "-")"
