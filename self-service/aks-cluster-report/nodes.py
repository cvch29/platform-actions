import json, sys, os, re
d = sys.argv[1]
nodes = json.load(open(os.path.join(d, "nodes.json")))["items"]
pods = json.load(open(os.path.join(d, "pods.json")))["items"]
top = {}
for l in open(os.path.join(d, "top-nodes.txt")):
    f = l.split()
    if len(f) >= 5: top[f[0]] = (f[1], f[2], f[3], f[4])
def mem_gi(q):
    m = re.match(r"^(\d+)(Ki|Mi|Gi)?$", q or "")
    if not m: return 0.0
    v, u = int(m.group(1)), m.group(2) or ""
    return v / {"Ki": 1024**2, "Mi": 1024, "Gi": 1, "": 1024**3}[u]
per = {}
for p in pods:
    if p["phase"] in ("Running", "Pending") and p.get("node"): per[p["node"]] = per.get(p["node"], 0) + 1
print("\n### Nodos\n\n| Nodo | Pool | VM | Zona | Estado | IP interna | CPU usada | Memoria usada | Memoria asignable | Pods |")
print("|---|---|---|---|---|---|---|---|---|---|")
tot_alloc = 0.0
for n in sorted(nodes, key=lambda n: n["metadata"]["name"]):
    md, st = n["metadata"], n["status"]
    lb = md.get("labels", {})
    ready = next((c["status"] for c in st.get("conditions", []) if c["type"] == "Ready"), "?")
    sched = " · cordon" if n.get("spec", {}).get("unschedulable") else ""
    ip = next((a["address"] for a in st.get("addresses", []) if a["type"] == "InternalIP"), "—")
    alloc = mem_gi(st.get("allocatable", {}).get("memory")); tot_alloc += alloc
    t = top.get(md["name"], ("—", "—", "—", "—"))
    print(f"| {md['name']} | {lb.get('kubernetes.azure.com/agentpool', '—')} | {lb.get('node.kubernetes.io/instance-type', '—')} "
          f"| {lb.get('topology.kubernetes.io/zone', '—')} | {'Ready' if ready == 'True' else 'NotReady'}{sched} | {ip} "
          f"| {t[0]} ({t[1]}) | {t[2]} ({t[3]}) | {alloc:.1f} Gi | {per.get(md['name'], 0)}/{st.get('allocatable', {}).get('pods', '—')} |")
print(f"\n**{len(nodes)} nodos** · memoria asignable total {tot_alloc:.1f} Gi")
