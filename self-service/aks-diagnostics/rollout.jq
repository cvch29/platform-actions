"fase: \(.status.phase // "-") · mensaje: \(.status.message // "-")",
"paso canary: \(.status.currentStepIndex // "-") de \(.spec.strategy.canary.steps // [] | length) · pausado: \(.spec.paused // false) · abortado: \(.status.abort // false)",
"réplicas: \(.status.replicas // 0) · actualizadas \(.status.updatedReplicas // 0) · listas \(.status.readyReplicas // 0) · disponibles \(.status.availableReplicas // 0)",
"hash estable: \(.status.stableRS // "-") · hash actual: \(.status.currentPodHash // "-")"
