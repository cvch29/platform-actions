export const TRIBU_ROLES = ['dev', 'dev-lt', 'qa'] as const;
export type TribuRole = (typeof TRIBU_ROLES)[number];

export interface TribuTeams {
  dev: string;
  lt: string;
  qa: string;
}

export function tribuTeams(tribu: string): TribuTeams {
  return { dev: `${tribu}-dev`, lt: `${tribu}-dev-lt`, qa: `${tribu}-qa` };
}

export function parseTribuTeam(slug: string): { tribu: string; role: TribuRole } | null {
  const m = /^([a-z][a-z0-9-]{1,28}[a-z0-9])-(dev-lt|dev|qa)$/.exec(slug);
  return m ? { tribu: m[1]!, role: m[2] as TribuRole } : null;
}
