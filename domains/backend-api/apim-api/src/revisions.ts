export interface Revision {
  number: number;
  description: string;
  isCurrent: boolean;
}

export type Plan =
  | { action: 'create-api'; revision: 1 }
  | { action: 'skip'; revision: number }
  | { action: 'release'; revision: number }
  | { action: 'create'; revision: number };

export function revisionsFrom(value: unknown): Revision[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((r: Record<string, unknown>) => ({
      number: Number(r.apiRevision),
      description: typeof r.description === 'string' ? r.description : '',
      isCurrent: r.isCurrent === true,
    }))
    .filter((r) => Number.isInteger(r.number) && r.number > 0);
}

export function plan(exists: boolean, revisions: Revision[], label: string): Plan {
  if (!exists) return { action: 'create-api', revision: 1 };
  const current = revisions.find((r) => r.isCurrent);
  if (current?.description === label) return { action: 'skip', revision: current.number };
  const previous = revisions
    .filter((r) => !r.isCurrent && r.description === label)
    .sort((a, b) => b.number - a.number)[0];
  if (previous) return { action: 'release', revision: previous.number };
  return { action: 'create', revision: Math.max(0, ...revisions.map((r) => r.number)) + 1 };
}

export function obsolete(revisions: Revision[], keep: number): number[] {
  return revisions
    .filter((r) => !r.isCurrent)
    .sort((a, b) => b.number - a.number)
    .slice(keep)
    .map((r) => r.number);
}

export function releaseId(revision: number, label: string): string {
  return `r${revision}-${label.replace(/[^A-Za-z0-9]+/g, '-')}`.replace(/-+$/, '').slice(0, 80);
}
