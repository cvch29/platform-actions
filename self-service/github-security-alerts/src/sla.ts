export interface Alert {
  repo: string;
  type: 'code' | 'dependency' | 'secret';
  severity: 'critical' | 'high' | 'medium' | 'low';
  created: string;
  url: string;
}

export type Sla = Record<Alert['severity'], number>;

export function parseSla(text: string): Sla {
  const out: Sla = { critical: 7, high: 30, medium: 90, low: 180 };
  for (const p of text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = /^(critical|high|medium|low)=(\d{1,3})$/.exec(p);
    if (!m) throw new Error(`SLA inválido: ${p}`);
    out[m[1] as Alert['severity']] = Number(m[2]);
  }
  return out;
}

export function severity(v: string | null | undefined): Alert['severity'] {
  const s = (v ?? '').toLowerCase();
  if (s === 'critical') return 'critical';
  if (s === 'high' || s === 'error') return 'high';
  if (s === 'medium' || s === 'moderate' || s === 'warning') return 'medium';
  return 'low';
}

export const overdue = (a: Alert, sla: Sla, now: Date): boolean =>
  (now.getTime() - new Date(a.created).getTime()) / 86_400_000 > sla[a.severity];

export interface Row {
  owner: string;
  open: number;
  critical: number;
  high: number;
  secrets: number;
  overdue: number;
}

export function bySquad(alerts: Alert[], ownerOf: (repo: string) => string, sla: Sla, now: Date): Row[] {
  const rows = new Map<string, Row>();
  for (const a of alerts) {
    const owner = ownerOf(a.repo);
    const r = rows.get(owner) ?? { owner, open: 0, critical: 0, high: 0, secrets: 0, overdue: 0 };
    r.open++;
    if (a.severity === 'critical') r.critical++;
    if (a.severity === 'high') r.high++;
    if (a.type === 'secret') r.secrets++;
    if (overdue(a, sla, now)) r.overdue++;
    rows.set(owner, r);
  }
  return [...rows.values()].sort((a, b) => b.overdue - a.overdue || b.critical - a.critical || b.open - a.open);
}
