export interface Health {
  crashRate: number;
  anrRate: number;
  users: number;
}

export interface Limits {
  maxCrash: number;
  maxAnr: number;
  haltFactor: number;
  minUsers: number;
}

export type Decision = { action: 'advance'; to: number } | { action: 'hold' | 'halt' | 'done'; reason: string };

export function decide(h: Health | null, current: number, steps: number[], l: Limits): Decision {
  if (current >= 1) return { action: 'done', reason: 'el rollout ya está al 100 %' };
  if (!h || h.users < l.minUsers)
    return { action: 'hold', reason: `datos insuficientes (${h?.users ?? 0} usuarios; mínimo ${l.minUsers})` };
  const detail = `crash ${(h.crashRate * 100).toFixed(2)} % · ANR ${(h.anrRate * 100).toFixed(2)} % · ${h.users} usuarios`;
  if (h.crashRate > l.maxCrash * l.haltFactor || h.anrRate > l.maxAnr * l.haltFactor)
    return { action: 'halt', reason: detail };
  if (h.crashRate > l.maxCrash || h.anrRate > l.maxAnr) return { action: 'hold', reason: `sobre el umbral: ${detail}` };
  const to = [...steps, 1].sort((a, b) => a - b).find((s) => s > current + 1e-9)!;
  return { action: 'advance', to };
}

export interface Release {
  name?: string;
  versionCodes?: string[];
  status: string;
  userFraction?: number;
  [k: string]: unknown;
}

export function apply(releases: Release[], d: { action: 'advance'; to: number } | { action: 'halt' }): Release[] {
  const active = releases.find((r) => r.status === 'inProgress');
  if (!active) throw new Error('No hay un rollout en curso en producción');
  if (d.action === 'halt') return releases.map((r) => (r === active ? { ...r, status: 'halted' } : r));
  if (d.to < 1) return releases.map((r) => (r === active ? { ...r, userFraction: d.to } : r));
  const { userFraction: _f, ...rest } = active;
  return [{ ...rest, status: 'completed' }, ...releases.filter((r) => r !== active && r.status !== 'completed')];
}

export function parseSteps(text: string): number[] {
  const s = text.split(',').map((x) => Number(x.trim()));
  if (!s.length || s.some((x) => !(x > 0 && x <= 1)))
    throw new Error('steps: fracciones entre 0 y 1 separadas por coma (ej. 0.1,0.2,0.5,1)');
  return s;
}

interface Row {
  metrics?: { metric: string; decimalValue?: { value?: string } }[];
}

export function worst(rows: Row[], metric: string): { rate: number; users: number } {
  let rate = 0;
  let users = 0;
  for (const r of rows) {
    const get = (m: string): number => Number(r.metrics?.find((x) => x.metric === m)?.decimalValue?.value ?? 0);
    rate = Math.max(rate, get(metric));
    users = Math.max(users, get('distinctUsers'));
  }
  return { rate, users };
}
