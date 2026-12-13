import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, message, orNull, status } from '@platform-actions/lib/github';
import { bool, choice, RX, str } from '@platform-actions/lib/inputs';

import { classify } from './teams.js';

async function main(): Promise<void> {
  const operation = choice('operation', ['inventory', 'remove'] as const);
  const org = str('organization', { required: true, pattern: RX.org });
  const user = str('user', { required: true, pattern: RX.user, message: 'user: login de GitHub inválido' });
  const gh = client(str('token', { required: true }));

  if (user.toLowerCase() === core.getInput('actor').toLowerCase()) fail('No puedes darte de baja a ti mismo');
  const membership = await orNull(gh.rest.orgs.getMembershipForUser({ org, username: user }));
  if (membership?.role === 'admin')
    fail(`${user} es owner de la organización: otro owner debe quitarle ese rol primero`);

  const repos = (await gh.paginate(gh.rest.repos.listForOrg, { org, per_page: 100 })).filter((r) => !r.archived);
  const direct: string[] = [];
  for (const r of repos) {
    const users = await gh.paginate(gh.rest.repos.listCollaborators, {
      owner: org,
      repo: r.name,
      affiliation: 'direct',
      per_page: 100,
    });
    if (users.some((u) => u.login.toLowerCase() === user.toLowerCase())) direct.push(r.name);
  }
  const mine: { slug: string; parent: string }[] = [];
  const errors: string[] = [];
  for (const t of await gh.paginate(gh.rest.teams.list, { org, per_page: 100 })) {
    try {
      const members = await gh.graphql<{ organization: { team: { members: { nodes: { login: string }[] } } | null } }>(
        'query($o: String!, $t: String!, $q: String!) { organization(login: $o) { team(slug: $t) { members(membership: IMMEDIATE, query: $q, first: 20) { nodes { login } } } } }',
        { o: org, t: t.slug, q: user },
      );
      if (members.organization.team?.members.nodes.some((n) => n.login.toLowerCase() === user.toLowerCase()))
        mine.push({ slug: t.slug, parent: t.parent?.slug ?? '' });
    } catch (e) {
      errors.push(`${t.slug}: ${message(e)}`);
    }
  }
  if (errors.length)
    fail(`No se pudo leer la pertenencia a ${errors.length} equipo(s): ${errors.slice(0, 5).join('; ')}`);
  const { managed, other } = classify(mine);

  if (operation === 'inventory') {
    core.setOutput('managed', JSON.stringify(managed));
    await core.summary
      .addHeading(`Accesos de ${user}`, 3)
      .addTable([
        ['Tipo', 'Detalle'].map((data) => ({ data, header: true })),
        ['Organización', membership ? `${membership.role} (${membership.state})` : 'no es miembro'],
        ['Equipos (Terraform)', managed.map((m) => m.slug).join(', ') || '—'],
        ['Otros equipos', other.join(', ') || '—'],
        ['Repos con acceso directo', direct.join(', ') || '—'],
      ])
      .write();
    return;
  }

  if (managed.length)
    fail(`Todavía pertenece a equipos gestionados por Terraform: ${managed.map((m) => m.slug).join(', ')}`);
  for (const slug of other) await gh.rest.teams.removeMembershipForUserInOrg({ org, team_slug: slug, username: user });
  for (const repo of direct) await gh.rest.repos.removeCollaborator({ owner: org, repo, username: user });
  let removed = false;
  if (bool('remove-from-organization')) {
    try {
      await gh.rest.orgs.removeMembershipForUser({ org, username: user });
      removed = true;
    } catch (e) {
      if (status(e) !== 404) throw e;
    }
  }
  await core.summary
    .addHeading(`Baja de ${user}`, 3)
    .addList([
      `Equipos retirados por API: ${other.join(', ') || 'ninguno'}`,
      `Accesos directos retirados: ${direct.join(', ') || 'ninguno'}`,
      `Organización: ${removed ? 'retirado' : 'sin cambios (la baja en el IdP la retira)'}`,
    ])
    .write();
}

run(main);
