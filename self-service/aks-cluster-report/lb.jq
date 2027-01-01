[.items[] | select(.spec.type == "LoadBalancer") | {
  ns: .metadata.namespace,
  name: .metadata.name,
  internal: (.metadata.annotations["service.beta.kubernetes.io/azure-load-balancer-internal"] // "false"),
  ip: ([.status.loadBalancer.ingress[]? | .ip // .hostname] | join(",")),
  ports: ([.spec.ports[] | "\(.port)/\(.protocol)"] | join(","))
}]
