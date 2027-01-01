import json, sys, os
d = sys.argv[1]
c = json.load(open(os.path.join(d, "cluster.json")))
pools = json.load(open(os.path.join(d, "nodepools.json")))
skus = json.load(open(os.path.join(d, "skus.json")))
egress = [l.strip() for l in open(os.path.join(d, "egress.txt")) if l.strip()]
n = c.get("networkProfile") or {}
api = c.get("apiServerAccessProfile") or {}
g = lambda *ks, src=c: next((v for v in [src.get(k) for k in ks] if v not in (None, "", [])), "—")
addons = ", ".join(k for k, v in (c.get("addonProfiles") or {}).items() if (v or {}).get("enabled")) or "—"
sec = c.get("securityProfile") or {}
rows = [
    ("Kubernetes", f"{c.get('kubernetesVersion')} (actual {c.get('currentKubernetesVersion', '—')})"),
    ("Estado", f"{(c.get('powerState') or {}).get('code', '—')} · {c.get('provisioningState')}"),
    ("SKU", f"{(c.get('sku') or {}).get('name', '—')} / {(c.get('sku') or {}).get('tier', '—')}"),
    ("Región", c.get("location")),
    ("Upgrade", f"{(c.get('autoUpgradeProfile') or {}).get('upgradeChannel') or 'none'} · node OS {(c.get('autoUpgradeProfile') or {}).get('nodeOSUpgradeChannel') or '—'}"),
    ("Red", f"plugin {g('networkPlugin', src=n)} · modo {g('networkPluginMode', src=n)} · dataplane {g('networkDataplane', src=n)} · policy {g('networkPolicy', src=n)}"),
    ("CIDRs", f"pods {g('podCidr', src=n)} · services {g('serviceCidr', src=n)} · DNS {g('dnsServiceIp', src=n)}"),
    ("Salida", f"{g('outboundType', src=n)} · LB {g('loadBalancerSku', src=n)} · IPs {', '.join(egress) or '—'}"),
    ("API server", ("privado · " + str(c.get("privateFqdn") or "—")) if api.get("enablePrivateCluster") else ("público · " + str(c.get("fqdn") or "—"))),
    ("IPs autorizadas API", ", ".join(api.get("authorizedIpRanges") or []) or "—"),
    ("Identidad", f"{(c.get('identity') or {}).get('type', '—')} · OIDC {((c.get('oidcIssuerProfile') or {}).get('enabled'))} · workload identity {((sec.get('workloadIdentity') or {}).get('enabled'))}"),
    ("Entra ID / RBAC", f"AAD {'sí' if c.get('aadProfile') else 'no'} · Azure RBAC {((c.get('aadProfile') or {}).get('enableAzureRbac'))} · local accounts {'off' if c.get('disableLocalAccounts') else 'on'}"),
    ("Add-ons", addons),
    ("RG de nodos", c.get("nodeResourceGroup")),
]
print("\n### Clúster (Azure)\n\n| | |\n|---|---|")
for k, v in rows: print(f"| {k} | {v} |")
print("\n### Node pools\n\n| Pool | Modo | VM | Familia | vCPU | RAM GB | Nodos | Autoscaling | Zonas | OS | Max pods | Versión |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|")
tot_nodes = tot_vcpu = tot_ram = tot_pods = 0
for p in sorted(pools, key=lambda p: (p.get("mode") != "System", p.get("name"))):
    s = skus.get(p.get("vmSize"), {})
    cnt = p.get("count") or 0
    auto = f"{p.get('minCount')}-{p.get('maxCount')}" if p.get("enableAutoScaling") else "no"
    try:
        tot_vcpu += cnt * int(s.get("vcpus") or 0); tot_ram += cnt * float(s.get("memoryGB") or 0)
    except ValueError: pass
    tot_nodes += cnt; tot_pods += cnt * (p.get("maxPods") or 0)
    print(f"| {p.get('name')} | {p.get('mode')} | {p.get('vmSize')} | {s.get('family') or '—'} | {s.get('vcpus') or '—'} | {s.get('memoryGB') or '—'} "
          f"| {cnt} | {auto} | {','.join(p.get('availabilityZones') or []) or '—'} | {p.get('osType')}/{p.get('osSku') or '—'} "
          f"| {p.get('maxPods')} | {p.get('orchestratorVersion')} |")
print(f"\n**Total:** {len(pools)} pools · {tot_nodes} nodos · {tot_vcpu} vCPU · {tot_ram:g} GB RAM · capacidad {tot_pods} pods")
