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
