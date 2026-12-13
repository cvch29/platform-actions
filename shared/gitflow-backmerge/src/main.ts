import * as core from '@actions/core';

import { run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';
import { createPr, findPr } from '@platform-actions/lib/pulls';

async function main(): Promise<void> {
  const tag = str('release-tag', { required: true, pattern: RX.finalTag, message: 'release-tag debe ser vX.Y.Z' });
  const src = str('source-branch', { required: true, pattern: RX.branch });
  const dst = str('target-branch', { required: true, pattern: RX.branch });
  const { owner, repo } = splitRepo(workflowRepo());
  const gh = client(str('github-token', { required: true }));

  const { data } = await gh.rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${dst}...${src}` });
  if (data.ahead_by === 0) {
    core.info('Sin cambios para back-merge');
    core.setOutput('pr-url', '');
    return;
  }
  const url =
    (await findPr(gh, owner, repo, dst, src)) ??
    (
      await createPr(gh, owner, repo, {
        base: dst,
        head: src,
        title: `chore(release): back-merge ${tag} a ${dst}`,
        body: `## Descripción\nBack-merge automático de ${tag} (${src} -> ${dst}).\n\n## Tipo de cambio\n- [x] chore\n\n## Evidencia\nRelease ${tag} publicado por el pipeline.\n`,
      })
    ).url;
  core.setOutput('pr-url', url);
  await core.summary.addRaw(`Back-merge: ${url}`, true).write();
}

run(main);
