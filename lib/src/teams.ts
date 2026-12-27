export const UNIDAD_ROLES = ['dev', 'dev-lt', 'qa'] as const;
export type UnidadRole = (typeof UNIDAD_ROLES)[number];

export interface UnidadTeams {
  dev: string;
  lt: string;
  qa: string;
}

export function unidadTeams(unidad: string): UnidadTeams {
  return { dev: `${unidad}-dev`, lt: `${unidad}-dev-lt`, qa: `${unidad}-qa` };
}
