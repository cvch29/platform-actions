import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { applyEnvironments, ENVIRONMENTS, type Env } from '@platform-actions/lib/environments';
import { client, exists } from '@platform-actions/lib/github';
import { choice, list, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  let branching = choice('branching-strategy', ['tbd', 'gitflow', 'auto'] as const);
  const releaseTeam = str('release-reviewers-team', { required: true, pattern: RX.team });
  const prodTeam = str('prod-reviewers-team', { required: true, pattern: RX.team });
  const platformTeam = str('platform-reviewers-team', { pattern: RX.team });
  const envs = list(core.getInput('environments'));
  if (!envs.length) fail('environments vacío');
  for (const e of envs)
    if (!(ENVIRONMENTS as readonly string[]).includes(e))
      fail(`environment no soportado: ${e} (dev|qa|release-approval|prod; prod también crea prod-approval)`);
  const gh = client(str('token', { required: true }));
  if (!(await exists(gh.rest.repos.get({ owner: org, repo }))))
    fail(`No existe el repositorio ${org}/${repo} (o la App no tiene acceso)`);

  if (branching === 'auto') {
    const detected = (await repoOwnership(gh, org, repo)).branching;
    if (detected !== 'tbd' && detected !== 'gitflow')
      fail(
        `${repo} no declara la estrategia (custom property branching o topic branching-tbd|gitflow): indícala en branching-strategy`,
      );
    branching = detected;
    core.info(`Estrategia detectada: ${branching}`);
  }
  core.setOutput('branching-strategy', branching);
  await applyEnvironments(gh, {
    org,
    repo,
    branching,
    environments: envs as Env[],
    releaseTeam,
    prodTeam,
    platformTeam,
  });
}

run(main);
