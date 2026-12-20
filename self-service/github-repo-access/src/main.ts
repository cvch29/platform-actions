import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull } from '@platform-actions/lib/github';
import { bool, choice, list, RX, str } from '@platform-actions/lib/inputs';

import { accessResult } from './access.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  if (repo.startsWith('platform-')) fail('El acceso a repos platform-* lo gestiona DevSecOps');
  const team = str('team-slug', { required: true, pattern: RX.team });
  const permission = choice('permission', ['pull', 'triage', 'push', 'maintain'] as const);
  const op = choice('operation', ['grant', 'revoke'] as const);
  const protectedTeams = list(str('protected-teams', { required: true }));
  if (protectedTeams.includes(team)) fail(`${team} es dueño o plataforma: su acceso no se modifica por autoservicio`);
  const dryRun = bool('dry-run');
  const gh = client(str('token', { required: true }));

  if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`No existe ${org}/${repo}`);
  if (!(await exists(gh.rest.teams.getByName({ org, team_slug: team })))) fail(`No existe el equipo ${team}`);
  const cur = await orNull(
    gh.rest.teams.checkPermissionsForRepoInOrg({
      org,
      team_slug: team,
      owner: org,
      repo,
      headers: { accept: 'application/vnd.github.v3.repository+json' },
    }),
  );
  const current = cur ? ((cur as { role_name?: string }).role_name ?? null) : null;
  if (current === 'admin') fail(`${team} tiene admin en ${repo}: lo revisa DevSecOps, no el autoservicio`);
  const normalized = current === 'write' ? 'push' : current === 'read' ? 'pull' : current;
  const result = accessResult(normalized, op, permission);
  if (result && !dryRun) {
    if (op === 'grant')
      await gh.rest.teams.addOrUpdateRepoPermissionsInOrg({ org, team_slug: team, owner: org, repo, permission });
    else await gh.rest.teams.removeRepoInOrg({ org, team_slug: team, owner: org, repo });
  }
  await core.summary
    .addHeading(
      `${dryRun ? '[dry-run] ' : ''}Acceso <code>${team}</code> → <code>${repo}</code>: ${result ?? 'sin cambios'}`,
      3,
    )
    .write();
}

run(main);
