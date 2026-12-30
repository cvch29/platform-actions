import { verticalTeams } from '@platform-actions/lib/teams';

export interface Finding {
  kind: string;
  who: string;
  where: string;
  detail: string;
}

export type Permission = 'pull' | 'triage' | 'push' | 'maintain' | 'admin';

const WRITE: Permission[] = ['push', 'maintain', 'admin'];

export function reviewTeams(
  repo: string,
  teams: { slug: string; permission: string }[],
  vertical: string,
  platformTeams: string[],
): Finding[] {
  const own = new Set([...platformTeams, ...Object.values(verticalTeams(vertical))]);
  return teams
    .filter((t) => !own.has(t.slug) && WRITE.includes(t.permission as Permission))
    .map((t) => ({ kind: 'equipo ajeno con escritura', who: t.slug, where: repo, detail: t.permission }));
}

export function reviewCollaborators(
  repo: string,
  users: { login: string; role: string; outside: boolean }[],
): Finding[] {
  return users.map((u) => ({
    kind: u.outside ? 'colaborador externo' : u.role === 'admin' ? 'admin directo' : 'acceso directo (sin equipo)',
    who: u.login,
    where: repo,
    detail: u.role,
  }));
}

const csvCell = (s: string): string => {
  const safe = /^[=+\-@\t]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (rows: Finding[]): string =>
  ['tipo,quien,donde,detalle', ...rows.map((r) => [r.kind, r.who, r.where, r.detail].map(csvCell).join(','))].join(
    '\n',
  ) + '\n';

export function countByKind(rows: Finding[]): [kind: string, n: number][] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.kind, (m.get(r.kind) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}
