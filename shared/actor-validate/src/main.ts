import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo, tolerant } from '@platform-actions/lib/github';
import { bool, list, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership, teamRole } from '@platform-actions/lib/ownership';

async function main(): Promise<void> {
  const actor = str('actor', { required: true, pattern: RX.login });
  const event = str('event', { required: true, pattern: /^[a-z_]{1,40}$/ });
  const requireSquad = bool('require-squad');
  const allowBots = bool('allow-bots');
  const trusted = list(
    str('trusted-bots', {
      pattern: /^[A-Za-z0-9-]+(\[bot\])?(,\s*[A-Za-z0-9-]+(\[bot\])?)*$/,
      message: 'trusted-bots inválido',
    }),
  );
  const admin = str('admin-team', { required: true, pattern: RX.team });
  const appToken = core.getInput('app-token');
  const full = workflowRepo();
  const { owner, repo } = splitRepo(full);

  const ok = async (mode: string, requester: string) => {
    core.setOutput('mode', mode);
    core.setOutput('requester', requester);
    core.info(`Ejecutor autorizado (${mode}): ${requester}`);
    await core.summary.addRaw(`Ejecutor autorizado (${mode}): ${requester}`, true).write();
  };

  if (event === 'schedule') return ok('system', 'schedule');
  if (actor.endsWith('[bot]')) {
    if (!allowBots) fail(`${actor}: los bots no pueden ejecutar esta etapa`);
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
  if (!requireSquad) return ok('repo', actor);

  const maintainer = perm === 'admin' || perm === 'maintain';
  if (!appToken) {
    core.warning(
      'Sin token de la App (cuenta personal, o la instalación no tiene Members/Custom properties read): no se puede comprobar el squad; se exige maintain/admin',
    );
    if (!maintainer) fail(`${actor} necesita maintain/admin en ${full} para ejecutar esta etapa (tiene ${perm})`);
    return ok('maintainer', actor);
  }
  const app = client(appToken);
  if (await tolerant(teamRole(app, owner, admin, actor), null)) return ok('admin', actor);
  const own = await repoOwnership(app, owner, repo);
  if (own.source !== 'none') {
    const team = `squad-${own.tribu}-${own.squad}`;
    if (await tolerant(teamRole(app, owner, team, actor), null)) return ok('squad', `${actor} (${team})`);
    fail(`${actor} no pertenece al squad dueño (${team}) ni a ${admin}: no puede ejecutar esta etapa manualmente`);
  }
  core.warning(`${full} no declara tribu/squad (custom properties o topics): se exige maintain/admin`);
  if (!maintainer) fail(`Sin squad dueño declarado, ${actor} necesita maintain/admin (tiene ${perm})`);
  return ok('maintainer', actor);
}

run(main);
