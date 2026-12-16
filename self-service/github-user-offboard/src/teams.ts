import { parseTribuTeam, type TribuRole } from '@platform-actions/lib/teams';

export interface Managed {
  slug: string;
  tribu: string;
  role: TribuRole;
}

export function classify(teams: { slug: string }[]): { managed: Managed[]; other: string[] } {
  const managed: Managed[] = [];
  const other: string[] = [];
  for (const t of teams) {
    const parsed = parseTribuTeam(t.slug);
    if (parsed) managed.push({ slug: t.slug, ...parsed });
    else other.push(t.slug);
  }
  return { managed, other };
}
