import json, sys, os
d = sys.argv[1]
pods = json.load(open(os.path.join(d, "pods.json")))["items"]
cap = 0
if os.path.exists(os.path.join(d, "nodes.json")):
    cap = sum(int(n["status"].get("allocatable", {}).get("pods", 0)) for n in json.load(open(os.path.join(d, "nodes.json")))["items"])
phases = ["Running", "Pending", "Succeeded", "Failed", "Unknown"]
ns = {}
for p in pods:
    ns.setdefault(p["ns"], {k: 0 for k in phases + ["NotReady", "Restarts"]})
    ns[p["ns"]][p["phase"] if p["phase"] in phases else "Unknown"] += 1
    if p["phase"] == "Running" and not p["ready"]: ns[p["ns"]]["NotReady"] += 1
    ns[p["ns"]]["Restarts"] += p["restarts"]
active = sum(1 for p in pods if p["phase"] in ("Running", "Pending"))
print(f"\n### Pods\n\n**{len(pods)} pods** en {len(ns)} namespaces · activos {active}" + (f" de {cap} de capacidad ({100 * active / cap:.0f}%)" if cap else ""))
print("\n| Namespace | Running | Pending | Failed | Succeeded | Running no Ready | Reinicios |\n|---|---|---|---|---|---|---|")
for k in sorted(ns, key=lambda k: -sum(ns[k][p] for p in phases)):
    v = ns[k]
    print(f"| {k} | {v['Running']} | {v['Pending']} | {v['Failed']} | {v['Succeeded']} | {v['NotReady']} | {v['Restarts']} |")
bad = [p for p in pods if p["phase"] in ("Pending", "Failed", "Unknown") or (p["phase"] == "Running" and not p["ready"]) or p["reason"] in ("CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull")]
if bad:
    print(f"\n**Pods con problemas ({len(bad)}, máx. 50)**\n\n| Namespace | Pod | Fase | Motivo | Reinicios | Nodo |\n|---|---|---|---|---|---|")
    for p in sorted(bad, key=lambda p: -p["restarts"])[:50]:
        print(f"| {p['ns']} | {p['name']} | {p['phase']} | {p['reason'] or '—'} | {p['restarts']} | {p.get('node') or '—'} |")
