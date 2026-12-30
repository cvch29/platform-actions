import { tolerant, type GitHub } from './github.js';
import { RX } from './inputs.js';

export type Properties = Record<string, string>;

export const DOMAIN_PREFIXES: [string, string][] = [
  ['ms-', 'backend-ms'],
  ['mic-', 'backend-ms'],
  ['fun-', 'backend-fun'],
  ['fn-', 'backend-fun'],
  ['api-', 'backend-api'],
  ['app-', 'mobile'],
  ['lib-', 'library'],
  ['db-', 'database'],
  ['iac-', 'infra'],
];

export const TECHNOLOGIES: Record<string, readonly string[]> = {
  'backend-ms': ['java', 'nodejs', 'golang'],
  'backend-fun': ['python'],
  'backend-api': ['openapi'],
  mobile: ['android', 'ios', 'react-native'],
  library: ['maven', 'gradle', 'npm', 'android', 'ios'],
  infra: ['terraform', 'none'],
};

export const ALL_TECHNOLOGIES = [...new Set(Object.values(TECHNOLOGIES).flat())];

export const domainOf = (repo: string): string =>
  DOMAIN_PREFIXES.find(([prefix]) => repo.toLowerCase().startsWith(prefix))?.[1] ?? '';

export const prefixOf = (dominio: string): string => DOMAIN_PREFIXES.find(([, d]) => d === dominio)?.[0] ?? '';

export async function repoProperties(gh: GitHub, owner: string, repo: string): Promise<Properties> {
  const values = await tolerant(
    gh.request('GET /repos/{owner}/{repo}/properties/values', { owner, repo }).then((r) => r.data),
    [] as { property_name: string; value: unknown }[],
  );
  return Object.fromEntries(
    values.filter((p) => typeof p.value === 'string' && p.value).map((p) => [p.property_name, p.value as string]),
  );
}

export type GrupoTipo = 'squad' | 'team';

export interface Ownership {
  vertical: string;
  grupo: string;
  grupoTipo: GrupoTipo | '';
  technology: string;
  proyecto: string;
  dominio: string;
  error: string;
}

export function ownershipOf(repo: string, props: Properties): Ownership {
  const vertical = props.cp_vertical ?? '';
  const squad = props.cp_squad ?? '';
  const team = props.cp_team ?? '';
  const base = {
    technology: props.cp_technology ?? '',
    proyecto: props.proyecto ?? '',
    dominio: domainOf(repo),
  };
  const none = { ...base, vertical: '', grupo: '', grupoTipo: '' as const };
  if (squad && team) return { ...none, error: 'el repo declara cp_squad y cp_team: deben ser excluyentes' };
  const grupo = squad || team;
  if (!vertical || !grupo) return { ...none, error: 'el repo no declara cp_vertical y cp_squad o cp_team' };
  if (!RX.kebab.test(vertical) || !RX.kebab.test(grupo))
    return { ...none, error: `valores inválidos: cp_vertical='${vertical}', grupo='${grupo}'` };
  return { ...base, vertical, grupo, grupoTipo: squad ? 'squad' : 'team', error: '' };
}

export async function repoOwnership(gh: GitHub, owner: string, repo: string): Promise<Ownership> {
  return ownershipOf(repo, await repoProperties(gh, owner, repo));
}

export async function teamRole(
  gh: GitHub,
  org: string,
  team: string,
  user: string,
): Promise<'member' | 'maintainer' | null> {
  try {
    const { data } = await gh.rest.teams.getMembershipForUserInOrg({ org, team_slug: team, username: user });
    return data.state === 'active' && (data.role === 'member' || data.role === 'maintainer') ? data.role : null;
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}
