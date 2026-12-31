import { parse, parseDocument, stringify } from 'yaml';

export type Env = 'dev' | 'qa' | 'prod';

const RESERVED =
  /^(default|argocd|argo-.*|arc-.*|istio-.*|kube-.*|kyverno|monitoring|k6|litmus|sonarqube|nexus|gatekeeper-system|app-routing-system)$/;

export function checkNamespace(ns: string): void {
  if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(ns)) throw new Error('namespace inválido (kebab-case, 3-40)');
  if (RESERVED.test(ns)) throw new Error(`namespace ${ns} reservado para la plataforma`);
}

export function addNamespace(text: string, ns: string): string | null {
  const doc = parseDocument(text);
  const list = (doc.toJS() as { namespaces?: string[] } | null)?.namespaces ?? [];
  if (list.includes(ns)) return null;
  doc.addIn(['namespaces'], ns);
  return doc.toString();
}

export const initialTag: Record<Env, string> = { dev: 'v0.0.0-dev.0', qa: 'v0.0.0-rc.0', prod: 'v0.0.0' };

export function appYaml(o: {
  service: string;
  namespace: string;
  team: string;
  sourceRepo: string;
  sourceRevision: string;
  chartRevision: string;
  baseService?: string;
  deployer?: 'pending' | 'helm';
}): string {
  return `# Parámetros del ApplicationSet. sourceRevision lo actualiza el pipeline (= image.tag; commit en tags -dev). deployer: pending = sin Application hasta el primer despliegue.\n${stringify(o)}`;
}

export function serviceValues(env: Env, service: string, team: string): string {
  return `# ${env} · ${service}. image.tag y platform.registry los actualiza el pipeline (gitops-promote). Lo común del ambiente está en envs/${env}/_platform.yml; el registry y el dominio son de cada servicio.\n${stringify(
    {
      image: { tag: initialTag[env] },
      platform: { team },
    },
  )}`;
}

export function previewName(service: string, pr: number): string {
  const name = `${service}-pr-${pr}`;
  if (name.length > 42) throw new Error(`${name} supera 42 caracteres: el servicio tiene un nombre demasiado largo`);
  return name;
}

export function previewValues(name: string, service: string, tag: string, domain: string, registry: string): string {
  return `# preview · ${name}. Lo crea y elimina aks-preview-environment.\n${stringify({
    service: { name },
    image: { name: service, tag },
    ingress: { enabled: true, host: `${name}.${domain}` },
    platform: { registry, ingress: { domain }, replicas: 1, autoscaling: { enabled: false } },
  })}`;
}

export function previewOf(dir: string): { service: string; pr: number } | null {
  const m = /^(.+)-pr-(\d+)$/.exec(dir);
  return m ? { service: m[1]!, pr: Number(m[2]) } : null;
}

export interface Quota {
  cpu: string;
  memory: string;
  pods: number;
}

export function checkQuota(q: Quota, max: { cpu: number; memoryGi: number; pods: number }): void {
  const cpu = /^\d{1,3}$/.test(q.cpu) ? Number(q.cpu) : NaN;
  const mem = /^(\d{1,4})Gi$/.exec(q.memory);
  if (!(cpu >= 1 && cpu <= max.cpu)) throw new Error(`cpu: entero de 1 a ${max.cpu} cores`);
  if (!mem || +mem[1]! < 1 || +mem[1]! > max.memoryGi) throw new Error(`memory: de 1Gi a ${max.memoryGi}Gi`);
  if (!(q.pods >= 1 && q.pods <= max.pods)) throw new Error(`pods: de 1 a ${max.pods}`);
}

export function setQuota(text: string, ns: string, q: Quota): string {
  const doc = parseDocument(text || 'namespaces: {}\n');
  doc.setIn(['namespaces', ns], doc.createNode({ cpu: q.cpu, memory: q.memory, pods: q.pods }));
  return doc.toString();
}

export function registryOf(values: string): string | null {
  const v = parse(values) as { platform?: { registry?: string } } | null;
  return v?.platform?.registry || null;
}

export function ingressDomain(values: string): string | null {
  const v = parse(values) as { platform?: { ingress?: { domain?: string } } } | null;
  return v?.platform?.ingress?.domain ?? null;
}
