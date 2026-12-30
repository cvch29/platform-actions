import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull, type GitHub } from '@platform-actions/lib/github';
import { bool, choice, RX, str } from '@platform-actions/lib/inputs';
import { VERTICAL_ROLES } from '@platform-actions/lib/teams';

import { plan } from './plan.js';

const isOrgMember = (gh: GitHub, org: string, username: string) =>
  exists(gh.rest.orgs.checkMembershipForUser({ org, username }));

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const vertical = str('vertical', {
    required: true,
    pattern: RX.kebab,
    message: 'vertical inválida (kebab-case, 3-30)',
  });
  const role = choice('team-role', VERTICAL_ROLES);
  const op = choice('operation', ['create', 'add', 'remove'] as const);
  const users = [
    ...new Set(
      str('users', { required: true })
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  if (users.length < 1 || users.length > 20) fail('users: entre 1 y 20 logins');
  for (const u of users) if (!RX.user.test(u)) fail(`login inválido: ${u}`);
  const description = core.getInput('description');
  if (description && (description.length < 10 || description.length > 150))
    fail('description entre 10 y 150 caracteres');
  const dryRun = bool('dry-run');
  const gh = client(str('token', { required: true }));
  const slug = `${vertical}-${role}`;
  core.setOutput('team-slug', slug);

  let team = await orNull(gh.rest.teams.getByName({ org, team_slug: slug }));
  if (!team && op !== 'create') fail(`No existe el equipo ${slug}: créalo con github-team-create`);
  const notMembers: string[] = [];
  if (op !== 'remove') for (const u of users) if (!(await isOrgMember(gh, org, u))) notMembers.push(u);
  if (notMembers.length)
    fail(`No son miembros de ${org} (el alta en la organización la hace el IdP): ${notMembers.join(', ')}`);

  const notes: string[] = [];
  const desc = description || team?.description || `Equipo ${role} de la vertical ${vertical}`;
  if (!team) {
    notes.push(`equipo ${slug} creado (visible, sin padre)`);
    if (!dryRun)
      team = (await gh.rest.teams.create({ org, name: slug, description: desc, privacy: 'closed' })).data as never;
  } else if (op === 'create') {
    const patch: Record<string, unknown> = {};
    if (team.parent) patch.parent_team_id = null;
    if (team.privacy !== 'closed') patch.privacy = 'closed';
    if (description && description !== team.description) patch.description = description;
    if (Object.keys(patch).length) {
      notes.push(`equipo ${slug} regularizado: ${Object.keys(patch).join(', ')}`);
      if (!dryRun) await gh.rest.teams.updateInOrg({ org, team_slug: slug, ...patch } as never);
    }
  }

  const current = new Set<string>();
  if (team)
    for (const m of await gh.paginate(gh.rest.teams.listMembersInOrg, { org, team_slug: slug, per_page: 100 }))
      current.add(m.login.toLowerCase());
  const maintainers = team
    ? (
        await gh.paginate(gh.rest.teams.listMembersInOrg, { org, team_slug: slug, role: 'maintainer', per_page: 100 })
      ).map((m) => m.login)
    : [];
  const changes = plan(current, users, op);
  if (!dryRun)
    for (const [u, result] of changes) {
      if (result === 'alta' || (op !== 'remove' && maintainers.includes(u)))
        await gh.rest.teams.addOrUpdateMembershipForUserInOrg({ org, team_slug: slug, username: u, role: 'member' });
      else if (result === 'baja')
        await gh.rest.teams.removeMembershipForUserInOrg({ org, team_slug: slug, username: u });
    }
  if (maintainers.length)
    core.warning(
      `${slug} tiene maintainers (${maintainers.join(', ')}): pueden gestionar el equipo desde la UI. Las altas y bajas son de DevSecOps`,
    );
  if (role === 'dev-lt' && op !== 'remove' && current.size + changes.filter(([, r]) => r === 'alta').length < 2)
    core.warning(`${slug} queda con menos de 2 líderes técnicos: sus propios PRs no se podrán aprobar`);

  await core.summary
    .addHeading(`${dryRun ? '[dry-run] ' : ''}Equipo <code>${slug}</code> · ${op}`, 3)
    .addList(notes.length ? notes : ['equipo sin cambios'])
    .addTable([
      ['Usuario', 'Resultado'].map((data) => ({ data, header: true })),
      ...changes.map(([u, r]) => [`<code>${u}</code>`, r]),
    ])
    .write();
}

run(main);
