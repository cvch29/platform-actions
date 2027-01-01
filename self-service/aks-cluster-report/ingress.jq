[.items[] | {
  ns: .metadata.namespace,
  name: .metadata.name,
  class: (.spec.ingressClassName // "—"),
  hosts: ([.spec.rules[]?.host // empty] | join(",")),
  ip: ([.status.loadBalancer.ingress[]? | .ip // .hostname] | join(","))
}]
