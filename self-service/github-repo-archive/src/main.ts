import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { withDecommissioned } from './topics.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  if (str('confirm') !== repo) fail(`confirm debe ser exactamente '${repo}'`);
  if (repo.startsWith('platform-')) fail('Los repos platform-* no se archivan por autoservicio');
  const gitops = str('gitops-repository', { pattern: RX.repoFull });
  const dryRun = bool('dry-run');
  const gh = client(str('token', { required: true }));

  const cur = await orNull(gh.rest.repos.get({ owner: org, repo }));
  if (!cur) fail(`No existe ${org}/${repo}`);
  if (cur.archived) {
    core.notice(`${repo} ya está archivado: sin cambios`);
    await core.summary.addHeading(`<code>${repo}</code> ya estaba archivado`, 3).write();
    return;
  }
  if (gitops) {
    const [owner, name] = gitops.split('/') as [string, string];
    const deployed = [];
    for (const env of ['dev', 'qa', 'prod'])
      if (await exists(gh.rest.repos.getContent({ owner, repo: name, path: `envs/${env}/${repo}` })))
        deployed.push(env);
    if (deployed.length)
      fail(
        `${repo} sigue desplegado en ${deployed.join(', ')} (${gitops}/envs/<env>/${repo}): retirar primero el despliegue GitOps`,
      );
  } else log.skip('Sin gitops-repository: no se comprueban despliegues');

  const topics = withDecommissioned(cur.topics ?? []);
  if (!dryRun) {
    await gh.rest.repos.replaceAllTopics({ owner: org, repo, names: topics });
    await gh.rest.repos.update({ owner: org, repo, archived: true });
  }
  await core.summary
    .addHeading(`${dryRun ? '[dry-run] ' : ''}Repositorio <code>${repo}</code> archivado`, 3)
    .addList([
      `topic <code>decommissioned</code>`,
      'archived: true (solo lectura; se revierte desde Settings → Unarchive)',
    ])
    .write();
}

run(main);
