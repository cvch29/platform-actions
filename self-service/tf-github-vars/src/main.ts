import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull, tolerant, type GitHub } from '@platform-actions/lib/github';
import { choice, list, str } from '@platform-actions/lib/inputs';
import { repoProperties } from '@platform-actions/lib/ownership';
import { parseReviewers } from '@platform-actions/lib/reviewers';

import {
  adoptableAccess,
  adoptedBase,
  applyAccess,
  applyMembers,
  REPO_KEYS,
  repoVars,
  type Json,
  type Members,
} from './vars.js';

type Params = Record<string, string>;

async function write(name: string, data: Json): Promise<string> {
  const file = join(process.env.RUNNER_TEMP ?? '/tmp', `${name}.tfvars.json`);
  await writeFile(file, JSON.stringify(data, null, 2));
  return file;
}
const userList = (s: string) => list(s).sort();
const membersTable = (m: Record<string, string>, h: [string, string]) => [
  h.map((data) => ({ data, header: true })),
  ...Object.entries(m).map(([k, v]) => [`<code>${k}</code>`, v]),
];

async function teamMembers(gh: GitHub, org: string, slug: string): Promise<Members> {
  const members: Members = {};
  for (const role of ['member', 'maintainer'] as const)
    for (const u of await gh.paginate(gh.rest.teams.listMembersInOrg, { org, team_slug: slug, role, per_page: 100 }))
      members[u.login] = role;
  return members;
}
const isOrgMember = (gh: GitHub, org: string, username: string) =>
  exists(gh.rest.orgs.checkMembershipForUser({ org, username }));

async function repository(gh: GitHub, p: Params, hasState: boolean, state: Json): Promise<void> {
  const org = p.organization!,
    repo = p.repository!,
    archived = p.archived === 'true',
    cmd = p.command;
  const cur = await orNull(gh.rest.repos.get({ owner: org, repo }));
  if (!cur && archived) fail(`No existe ${org}/${repo}`);
  if (archived && p['gitops-repository']) {
    const [owner, name] = p['gitops-repository'].split('/') as [string, string];
    for (const e of ['dev', 'qa', 'prod'])
      if (await exists(gh.rest.repos.getContent({ owner, repo: name, path: `envs/${e}/${repo}` })))
        fail(
          `${repo} sigue desplegado en ${e} (${p['gitops-repository']}/envs/${e}/${repo}): retirar primero el despliegue GitOps`,
        );
  } else if (archived) core.warning('Sin gitops-repository: no se comprueban despliegues');

  let base: Json = hasState ? ((state.settings as Json) ?? {}) : {};
  const imports: Json = { import_existing: true, existing_rulesets: {}, existing_deployment_policies: {} };
  const adopting = !!cur && !hasState;
  if (adopting) {
    core.notice(`${repo} existe pero no está en el state: se adopta con import`);
    base = adoptedBase(cur, await tolerant(repoProperties(gh, org, repo), {}));
    const rulesets = await gh.paginate(gh.rest.repos.getRepoRulesets, {
      owner: org,
      repo,
      includes_parents: false,
      per_page: 100,
    });
    imports.existing_rulesets = Object.fromEntries(
      rulesets.filter((r) => /^platform-(integration|release-branches|tags)$/.test(r.name)).map((r) => [r.name, r.id]),
    );
    const policies: Record<string, number> = {};
    for (const e of ['dev', 'qa', 'release', 'prod']) {
      const found = await tolerant(
        gh.paginate(gh.rest.repos.listDeploymentBranchPolicies, {
          owner: org,
          repo,
          environment_name: e,
          per_page: 100,
        }) as Promise<{ id?: number; name?: string; type?: string }[]>,
        [],
      );
      for (const x of found) if (x.id && x.name) policies[`${e}|${x.type ?? 'branch'}:${x.name}`] = x.id;
    }
    imports.existing_deployment_policies = policies;
  }
  if (cur && !hasState && p['template-repository']) core.notice('El repositorio ya existe: se ignora el template');

  const explicit = Object.fromEntries(
    REPO_KEYS.map((k) => [
      k,
      p[k === 'template' ? 'template-repository' : k === 'branching' ? 'branching-strategy' : k] ?? '',
    ]),
  );
  const bypassApps = list(p['release-bypass-apps'] ?? '');
  if (bypassApps.some((a) => !/^[a-z0-9][a-z0-9-]{0,33}$/.test(a)))
    fail(`release-bypass-apps inválido: ${bypassApps.join(', ')}`);
  const reviewers = parseReviewers(p['required-reviewers'] ?? '');
  const { vars, missing } = repoVars(base, explicit, {
    organization: org,
    name: repo,
    admin_team: p['admin-team'],
    ...(bypassApps.length ? { release_bypass_apps: bypassApps } : {}),
    ...(reviewers.length ? { required_reviewers: reviewers } : {}),
  });
  if (missing.length)
    fail(`Falta ${missing.join(', ')} (no viene en los inputs, ni en el state, ni en el repositorio)`);

  const adopt = adopting && archived;
  const main = !(adopt && cmd === 'plan');
  if (!main) core.notice('plan: se muestra la adopción; el archivado se planifica tras aplicarla');
  core.setOutput('adopt', String(adopt));
  core.setOutput('main', String(main));
  core.setOutput('adopt-file', await write('tf-repo-adopt', { ...vars, ...imports, archived: false }));
  core.setOutput('file', await write('tf-repo', { ...vars, ...(adopting && !adopt ? imports : {}), archived }));
  await core.summary
    .addHeading(`Repositorio <code>${repo}</code> · Terraform (${cmd})`, 3)
    .addList([
      `En state: ${hasState} · existe en GitHub: ${!!cur} · adopción (import): ${adopting} · archivar: ${archived}`,
      `tribu ${vars.tribu} · squad ${vars.squad} · ${vars.family}/${vars.stack} · ${vars.branching} · ${vars.visibility}`,
    ])
    .write();
}

async function team(gh: GitHub, p: Params, hasState: boolean, state: Json, slug: string): Promise<void> {
  const org = p.organization!;
  if (p.squad && !(await exists(gh.rest.teams.getByName({ org, team_slug: `tribu-${p.tribu}` }))))
    fail(`No existe la tribu tribu-${p.tribu}: créala primero`);
  let members: Members = hasState ? ((state.members as Members) ?? {}) : {};
  let importing = false;
  if (!hasState && (await exists(gh.rest.teams.getByName({ org, team_slug: slug })))) {
    importing = true;
    core.notice(`${slug} existe pero no está en el state: se adopta con sus miembros actuales`);
    members = await teamMembers(gh, org, slug);
  }
  const importMembers = importing ? Object.keys(members).sort() : [];
  for (const u of userList(p.maintainers ?? '')) {
    if (!(await isOrgMember(gh, org, u)))
      fail(`${u} no es miembro de ${org} (el alta en la organización la hace el IdP)`);
    members[u] = 'maintainer';
  }
  core.setOutput(
    'file',
    await write('tf-team', {
      organization: org,
      tribu: p.tribu,
      squad: p.squad ?? '',
      description: p.description,
      members,
      import_existing: importing,
      import_members: importMembers,
    }),
  );
  await core.summary
    .addHeading(`Equipo <code>${slug}</code> · Terraform`, 3)
    .addRaw(`En state: ${hasState} · adopción (import): ${importing}`, true)
    .addTable(membersTable(members, ['Usuario', 'Rol']))
    .write();
}

async function teamMembersOp(gh: GitHub, p: Params, hasState: boolean, state: Json, slug: string): Promise<void> {
  const org = p.organization!,
    op = p.operation as 'add' | 'remove',
    role = p.role as 'member' | 'maintainer';
  const t = await orNull(gh.rest.teams.getByName({ org, team_slug: slug }));
  if (!t) fail(`No existe el equipo ${slug}`);
  let current: Members,
    description: string,
    importMembers: string[] = [];
  if (hasState) {
    current = (state.members as Members) ?? {};
    description = String(state.description ?? '');
  } else {
    core.notice(`${slug} no está en el state: se adopta con sus miembros actuales`);
    current = await teamMembers(gh, org, slug);
    importMembers = Object.keys(current).sort();
    description = t.description ?? '';
  }
  if (description.length < 10) description = `Equipo ${slug} (gestionado por Terraform)`;
  const users = userList(p.users ?? '');
  const invalid =
    op === 'add'
      ? (await Promise.all(users.map(async (u) => ((await isOrgMember(gh, org, u)) ? null : u)))).filter(
          (u): u is string => !!u,
        )
      : [];
  const { members, results } = applyMembers(
    current,
    users.filter((u) => !invalid.includes(u)),
    op,
    role,
  );
  const rows = [...results, ...invalid.map((u): [string, string] => [u, '❌ no es miembro de la organización'])];
  await core.summary
    .addHeading(`${op === 'add' ? `Alta (${role})` : 'Baja'} en <code>${slug}</code> · Terraform`, 3)
    .addTable(membersTable(Object.fromEntries(rows), ['Usuario', 'Resultado']))
    .write();
  if (invalid.length)
    fail(`${invalid.length} usuario(s) no son miembros de ${org} (${invalid.join(', ')}): no se aplica nada`);
  if (!Object.values(members).includes('maintainer'))
    core.warning(`${slug} queda sin maintainers gestionados: nadie del equipo podrá aprobar altas/bajas`);
  core.setOutput(
    'file',
    await write('tf-team-members', {
      organization: org,
      tribu: p.tribu,
      squad: p.squad ?? '',
      description,
      members,
      import_existing: !hasState,
      import_members: importMembers,
    }),
  );
}

async function repoAccess(gh: GitHub, p: Params, hasState: boolean, state: Json): Promise<void> {
  const org = p.organization!,
    repo = p.repository!,
    teamSlug = p['team-slug']!,
    op = p.operation as 'grant' | 'revoke';
  if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`No existe ${org}/${repo}`);
  const prot = list(p['protected-teams'] ?? '');
  let current = hasState ? ((state.access as Record<string, string>) ?? {}) : {};
  let importTeams: string[] = [];
  if (!hasState) {
    current = adoptableAccess(await gh.paginate(gh.rest.repos.listTeams, { owner: org, repo, per_page: 100 }), prot);
    importTeams = Object.keys(current).sort();
    if (importTeams.length) core.notice(`Se adoptan accesos existentes: ${importTeams.join(', ')}`);
  }
  if (op === 'grant' && !(await exists(gh.rest.teams.getByName({ org, team_slug: teamSlug }))))
    fail(`No existe el equipo ${teamSlug}`);
  const { access, result } = applyAccess(current, teamSlug, op, p.permission!);
  core.setOutput(
    'file',
    await write('tf-repo-access', {
      organization: org,
      repository: repo,
      access,
      protected_teams: prot,
      import_teams: importTeams,
    }),
  );
  await core.summary
    .addHeading(`Acceso <code>${teamSlug}</code> → <code>${repo}</code> · Terraform: ${result}`, 3)
    .addTable(membersTable(access, ['Equipo', 'Permiso']))
    .write();
}

async function main(): Promise<void> {
  const resource = choice('resource', ['repository', 'team', 'team-members', 'repo-access'] as const);
  const params = JSON.parse(core.getInput('params', { required: true })) as Params;
  const hasState = core.getInput('has-state') === 'true';
  const state = hasState ? (JSON.parse(core.getInput('state-json') || '{}') as Json) : {};
  const slug = str('team-slug-computed');
  const gh = client(str('token', { required: true }));
  if (resource === 'repository') return repository(gh, params, hasState, state);
  if (resource === 'repo-access') return repoAccess(gh, params, hasState, state);
  if (!slug) fail('team-slug-computed es obligatorio para team / team-members');
  return resource === 'team'
    ? team(gh, params, hasState, state, slug)
    : teamMembersOp(gh, params, hasState, state, slug);
}

run(main);
