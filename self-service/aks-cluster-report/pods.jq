{items: [.items[] | {
  ns: .metadata.namespace,
  name: .metadata.name,
  node: .spec.nodeName,
  phase: .status.phase,
  reason: (.status.reason // ([.status.containerStatuses[]?.state.waiting.reason // empty][0]) // ""),
  ready: ([.status.containerStatuses[]? | .ready] | all),
  restarts: ([.status.containerStatuses[]?.restartCount] | add // 0)
}]}
