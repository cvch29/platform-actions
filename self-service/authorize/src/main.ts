import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client } from '@platform-actions/lib/github';
import { choice, list, RX, str } from '@platform-actions/lib/inputs';
import { teamRole } from '@platform-actions/lib/ownership';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const actor = str('actor', { required: true, pattern: RX.login });
  const teams = list(
    str('teams', {
      required: true,
      pattern: /^[a-z0-9][a-z0-9-]*(,[a-z0-9][a-z0-9-]*)*$/,
      message: 'teams debe ser una lista de slugs separada por coma',
    }),
  );
  const role = choice('role', ['member', 'maintainer'] as const);
  const admin = str('admin-team', { pattern: RX.team });
  const trusted = list(str('trusted-dispatchers'));
  const requestedBy = str('requested-by', { pattern: /^[A-Za-z0-9._%+@-]{1,100}$/ });

  const allow = async (mode: string, requester: string) => {
    core.setOutput('mode', mode);
    core.setOutput('requester', requester);
    core.info(`Autorizado (${mode}): ${requester}`);
    await core.summary.addRaw(`Autorizado (${mode}): ${requester}`, true).write();
  };

  if (trusted.includes(actor)) {
    if (!requestedBy) fail(`${actor} es dispatcher de confianza pero no informó requested-by`);
    return allow('delegated', `${requestedBy} (vía ${actor})`);
  }
  if (actor.endsWith('[bot]')) fail(`El bot ${actor} no está en trusted-dispatchers`);

  const gh = client(str('token', { required: true }));
  if (admin && (await teamRole(gh, org, admin, actor))) return allow('admin', actor);
  for (const t of teams) {
    const r = await teamRole(gh, org, t, actor);
    if (r && (role === 'member' || r === 'maintainer')) return allow('team', actor);
  }
  fail(
    `${actor} no es ${role} de ${teams.join(' ni ')} (ni del equipo administrador). Solicita acceso a un maintainer del equipo.`,
  );
}

run(main);
