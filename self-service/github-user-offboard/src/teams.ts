export interface Managed {
  slug: string;
  tribu: string;
  squad: string;
}

export function classify(teams: { slug: string; parent: string }[]): { managed: Managed[]; other: string[] } {
  const managed: Managed[] = [];
  const other: string[] = [];
  for (const t of teams) {
    if (t.slug.startsWith('tribu-')) managed.push({ slug: t.slug, tribu: t.slug.slice(6), squad: '' });
    else if (t.parent.startsWith('tribu-') && t.slug.startsWith(`squad-${t.parent.slice(6)}-`)) {
      const tribu = t.parent.slice(6);
      managed.push({ slug: t.slug, tribu, squad: t.slug.slice(`squad-${tribu}-`.length) });
    } else other.push(t.slug);
  }
  return { managed, other };
}
