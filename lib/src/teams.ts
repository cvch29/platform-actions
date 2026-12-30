export const VERTICAL_ROLES = ['dev', 'dev-lt', 'qa'] as const;
export type VerticalRole = (typeof VERTICAL_ROLES)[number];

export interface VerticalTeams {
  dev: string;
  lt: string;
  qa: string;
}

export const isLegacyTeam = (slug: string): boolean =>
  /^(tribu|squad)-/.test(slug) && !VERTICAL_ROLES.some((r) => slug.endsWith(`-${r}`));

export function verticalTeams(vertical: string): VerticalTeams {
  return { dev: `${vertical}-dev`, lt: `${vertical}-dev-lt`, qa: `${vertical}-qa` };
}
