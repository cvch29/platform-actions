export type Json = Record<string, unknown>;
export type Members = Record<string, 'member' | 'maintainer'>;
export type Access = Record<string, string>;

const nonEmpty = (o: Record<string, string | null | undefined>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '')) as Record<string, string>;

export const REPO_KEYS = [
  'description',
  'visibility',
  'template',
  'tribu',
  'squad',
  'family',
  'stack',
  'branching',
] as const;
export const REPO_REQUIRED = ['description', 'tribu', 'squad', 'family', 'stack', 'branching'] as const;

export function repoVars(base: Json, explicit: Record<string, string>, fixed: Json): { vars: Json; missing: string[] } {
  const vars: Json = { visibility: 'internal', ...base, ...nonEmpty(explicit), ...fixed };
  const missing = REPO_REQUIRED.filter((k) => typeof vars[k] !== 'string' || !(vars[k] as string).length);
  return { vars, missing };
}

export function adoptedBase(
  repo: { description?: string | null; visibility?: string },
  props: Record<string, string>,
): Json {
  return nonEmpty({
    description: repo.description,
    visibility: repo.visibility,
    tribu: props.tribu,
    squad: props.squad,
    family: props.family,
    stack: props.stack,
    branching: props.branching,
  });
}

export function applyMembers(
  current: Members,
  users: string[],
  op: 'add' | 'remove',
  role: 'member' | 'maintainer',
): { members: Members; results: [string, string][] } {
  const members = { ...current };
  const results: [string, string][] = [];
  for (const u of users) {
    const cur = members[u];
    if (op === 'add') {
      members[u] = role;
      results.push([u, cur === role ? `sin cambios (${role})` : cur ? `${cur} → ${role}` : `alta (${role})`]);
    } else {
      delete members[u];
      results.push([u, cur ? 'baja' : 'no era miembro (gestionado)']);
    }
  }
  return { members, results };
}

export function applyAccess(
  current: Access,
  team: string,
  op: 'grant' | 'revoke',
  permission: string,
): { access: Access; result: string } {
  const access = { ...current };
  const cur = access[team];
  if (op === 'grant') {
    access[team] = permission;
    return {
      access,
      result:
        cur === permission
          ? `sin cambios (${permission})`
          : cur
            ? `${cur} → ${permission}`
            : `otorgado (${permission})`,
    };
  }
  delete access[team];
  return { access, result: cur ? 'revocado' : 'no tenía acceso gestionado' };
}

export function adoptableAccess(teams: { slug: string; permission: string }[], protectedTeams: string[]): Access {
  return Object.fromEntries(
    teams
      .filter((t) => t.permission !== 'admin' && !protectedTeams.includes(t.slug))
      .map((t) => [t.slug, t.permission]),
  );
}
