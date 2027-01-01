export type Match = Record<string, string>;

export const PROP = /^[a-z][a-z0-9_]{0,74}$/;

export function matches(match: Match, props: Record<string, unknown>): boolean {
  return Object.entries(match).every(([p, v]) => props[p] === v);
}

export function mostSpecific<T extends { match: Match }>(rules: T[], props: Record<string, unknown>): T[] {
  const hits = rules.filter((r) => matches(r.match, props));
  if (!hits.length) return [];
  const top = Math.max(...hits.map((h) => Object.keys(h.match).length));
  return hits.filter((h) => Object.keys(h.match).length === top);
}

export const describeMatch = (match: Match): string =>
  Object.entries(match)
    .map(([p, v]) => `${p}=${v}`)
    .join(', ');
