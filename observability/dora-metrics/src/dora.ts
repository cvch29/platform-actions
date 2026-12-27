export interface Run {
  id: number;
  kind: 'prod' | 'rollback';
  ok: boolean;
  end: Date;
  version: string;
}

export interface Dora {
  deploys: number;
  prodRuns: number;
  failedRuns: number;
  rollbacks: number;
  reverted: number;
  perWeek: number;
  changeFailureRate: number | null;
  leadHours: number | null;
  restoreHours: number | null;
}

const HOUR = 3_600_000;

export function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export const versionOf = (title: string): string => /\bv\d+\.\d+\.\d+\b/.exec(title)?.[0] ?? '';

export function restores(runs: Run[]): { deploy: Run; hours: number }[] {
  const ok = runs.filter((r) => r.ok).sort((a, b) => a.end.getTime() - b.end.getTime());
  const out: { deploy: Run; hours: number }[] = [];
  let live: Run | null = null;
  for (const r of ok) {
    if (r.kind === 'prod') live = r;
    else if (live) {
      out.push({ deploy: live, hours: (r.end.getTime() - live.end.getTime()) / HOUR });
      live = null;
    }
  }
  return out;
}

export const perWeek = (deploys: number, days: number): number => Math.round((deploys / (days / 7)) * 100) / 100;

export const rate = (part: number, total: number): number | null =>
  total ? Math.round((part / total) * 1000) / 10 : null;

export function dora(runs: Run[], leads: number[], days: number, deployments?: number): Dora {
  const prodRuns = runs.filter((r) => r.kind === 'prod' && r.ok).length;
  const deploys = deployments ?? prodRuns;
  const rb = restores(runs);
  return {
    deploys,
    prodRuns,
    failedRuns: runs.filter((r) => r.kind === 'prod' && !r.ok).length,
    rollbacks: runs.filter((r) => r.kind === 'rollback' && r.ok).length,
    reverted: rb.length,
    perWeek: perWeek(deploys, days),
    changeFailureRate: rate(rb.length, prodRuns),
    leadHours: median(leads),
    restoreHours: median(rb.map((r) => r.hours)),
  };
}

export const hours = (h: number | null): string =>
  h === null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`;
