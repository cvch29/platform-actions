import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';
import { findRelease, publishRelease } from '@platform-actions/lib/releases';

async function main(): Promise<void> {
  const tag = str('tag', { required: true, pattern: RX.finalTag, message: 'tag debe ser vX.Y.Z' });
  const { owner, repo } = splitRepo(workflowRepo());
  const gh = client(str('github-token', { required: true }));
  const rel = await findRelease(gh, owner, repo, tag);
  if (!rel) fail(`No existe el Release ${tag} (lo crea el sign-off de QA)`);
  if (rel.draft || rel.prerelease) {
    await publishRelease(gh, owner, repo, rel.id);
    await core.summary.addHeading(`Release ${tag} publicado (Latest)`, 3).write();
  } else {
    core.notice(`${tag} ya estaba publicado`);
  }
  core.setOutput('url', rel.html_url);
}

run(main);
