export interface Run {
  kind: 'prod' | 'rollback';
  ok: boolean;
  end: Date;
  version: string;
}

export interface Dora {
  deploys: number;
  failedRuns: number;
  rollbacks: number;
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

export function dora(runs: Run[], leads: number[], days: number): Dora {
  const deploys = runs.filter((r) => r.kind === 'prod' && r.ok).length;
  const rb = restores(runs);
  return {
    deploys,
    failedRuns: runs.filter((r) => r.kind === 'prod' && !r.ok).length,
    rollbacks: runs.filter((r) => r.kind === 'rollback' && r.ok).length,
    perWeek: Math.round((deploys / (days / 7)) * 100) / 100,
    changeFailureRate: deploys ? Math.round((rb.length / deploys) * 1000) / 10 : null,
    leadHours: median(leads),
    restoreHours: median(rb.map((r) => r.hours)),
  };
}

export const hours = (h: number | null): string =>
  h === null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`;
