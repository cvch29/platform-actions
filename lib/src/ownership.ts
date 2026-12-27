import { tolerant, type GitHub } from './github.js';
import { RX } from './inputs.js';

export type Properties = Record<string, string>;

export async function repoProperties(gh: GitHub, owner: string, repo: string): Promise<Properties> {
  const values = await tolerant(
    gh.request('GET /repos/{owner}/{repo}/properties/values', { owner, repo }).then((r) => r.data),
    [] as { property_name: string; value: unknown }[],
  );
  return Object.fromEntries(
    values.filter((p) => typeof p.value === 'string' && p.value).map((p) => [p.property_name, p.value as string]),
  );
}

export async function repoTopics(gh: GitHub, owner: string, repo: string): Promise<string[]> {
  return tolerant(
    gh.rest.repos.getAllTopics({ owner, repo }).then((r) => r.data.names),
    [],
  );
}

const fromTopics = (topics: string[], prefix: string) =>
  topics.find((t) => t.startsWith(`${prefix}-`))?.slice(prefix.length + 1) ?? '';

export interface Ownership {
  unidad: string;
  equipo: string;
  branching: string;
  dominio: string;
  stack: string;
  source: 'properties' | 'topics' | 'none';
}

export async function repoOwnership(gh: GitHub, owner: string, repo: string): Promise<Ownership> {
  const props = await repoProperties(gh, owner, repo);
  let unidad = props.unidad ?? '',
    equipo = props.equipo ?? '',
    branching = props.branching ?? '';
  let source: Ownership['source'] = 'properties';
  let topics: string[] | null = null;
  if (!unidad || !equipo) {
    topics = await repoTopics(gh, owner, repo);
    unidad = fromTopics(topics, 'unidad');
    equipo = fromTopics(topics, 'equipo');
    source = 'topics';
  }
  if (!branching) branching = fromTopics(topics ?? (await repoTopics(gh, owner, repo)), 'branching');
  if (!RX.kebab.test(unidad) || !RX.kebab.test(equipo)) {
    unidad = '';
    equipo = '';
    source = 'none';
  }
  return { unidad, equipo, branching, dominio: props.dominio ?? '', stack: props.stack ?? '', source };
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
