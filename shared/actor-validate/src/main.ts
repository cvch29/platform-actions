import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo, tolerant } from '@platform-actions/lib/github';
import { bool, list, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { teamRole } from '@platform-actions/lib/ownership';
import { verticalTeams } from '@platform-actions/lib/teams';

async function main(): Promise<void> {
  const actor = str('actor', { required: true, pattern: RX.login });
  const event = str('event', { required: true, pattern: /^[a-z_]{1,40}$/ });
  const requireOwner = bool('require-owner');
  const allowBots = bool('allow-bots');
  const trusted = list(
    str('trusted-bots', {
      pattern: /^[A-Za-z0-9-]+(\[bot\])?(,\s*[A-Za-z0-9-]+(\[bot\])?)*$/,
      message: 'trusted-bots inválido',
    }),
  );
  const admin = str('admin-team', { required: true, pattern: RX.team });
  const operator = str('operator-team', { pattern: RX.team });
  const appToken = core.getInput('app-token');
  const vertical = str('vertical', {
    pattern: RX.kebab,
    message: 'vertical inválida (custom property cp_vertical en kebab-case)',
  });
  const full = workflowRepo();
  const { owner, repo } = splitRepo(full);

  const ok = async (mode: string, requester: string) => {
    core.setOutput('mode', mode);
    core.setOutput('requester', requester);
    log.ok(`Ejecutor autorizado (${mode}): ${requester}`);
    await core.summary.addRaw(`Ejecutor autorizado (${mode}): ${requester}`, true).write();
  };

  if (event === 'schedule') return ok('system', 'schedule');
  if (actor.endsWith('[bot]')) {
    if (!allowBots) fail(`${actor}: los bots no pueden ejecutar este job`);
    if (!trusted.includes(actor)) fail(`${actor} no está en la lista de bots de confianza (PIPELINE_TRUSTED_BOTS)`);
    return ok('bot', actor);
  }
  const gh = client(str('github-token', { required: true }));
  const perm = await tolerant(
    gh.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: actor }).then((r) => r.data.permission),
    '',
  );
  if (!['admin', 'maintain', 'write'].includes(perm))
    fail(`${actor} no tiene permiso de escritura en ${full} (permiso: ${perm || 'ninguno'})`);
  if (!requireOwner) return ok('repo', actor);

  const maintainer = perm === 'admin' || perm === 'maintain';
  if (!appToken) {
    core.warning(
      'Sin token de la App (cuenta personal, o la instalación no tiene Members read): no se puede comprobar la vertical; se exige maintain/admin',
    );
    if (!maintainer) fail(`${actor} necesita maintain/admin en ${full} para ejecutar este job (tiene ${perm})`);
    return ok('maintainer', actor);
  }
  const app = client(appToken);
  if (await tolerant(teamRole(app, owner, admin, actor), null)) return ok('admin', actor);
  if (operator && (await tolerant(teamRole(app, owner, operator, actor), null)))
    return ok('operator', `${actor} (${operator})`);
  if (vertical) {
    const teams = Object.values(verticalTeams(vertical));
    for (const team of teams)
      if (await tolerant(teamRole(app, owner, team, actor), null)) return ok('vertical', `${actor} (${team})`);
    fail(
      `${actor} no pertenece a los equipos de la vertical dueña (${teams.join(', ')}) ni a ${[operator, admin].filter(Boolean).join(' / ')}: no puede ejecutar este job manualmente`,
    );
  }
  core.warning(`${full} no declara la custom property cp_vertical: se exige maintain/admin`);
  if (!maintainer) fail(`Sin vertical dueña declarada, ${actor} necesita maintain/admin (tiene ${perm})`);
  return ok('maintainer', actor);
}

run(main);
