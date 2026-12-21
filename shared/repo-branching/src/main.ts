import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo } from '@platform-actions/lib/github';
import { str } from '@platform-actions/lib/inputs';
import { repoProperties, repoTopics } from '@platform-actions/lib/ownership';

const STRATEGY = /^(tbd|gitflow)$/;

async function main(): Promise<void> {
  const declared = str('branching-strategy', {
    pattern: STRATEGY,
    message: 'branching-strategy debe ser tbd|gitflow',
  });
  const gh = client(str('github-token', { required: true }));
  const full = workflowRepo();
  const { owner, repo } = splitRepo(full);

  let source = 'property';
  let strategy = (await repoProperties(gh, owner, repo)).branching ?? '';
  if (!strategy) {
    source = 'topic';
    strategy =
      (await repoTopics(gh, owner, repo)).find((t) => t.startsWith('branching-'))?.slice('branching-'.length) ?? '';
  }

  if (declared) {
    if (strategy && strategy !== declared)
      core.warning(
        `El workflow envía branching-strategy ${declared}, pero ${full} declara ${strategy}: se usa ${declared}`,
      );
    source = 'input';
    strategy = declared;
  }
  if (!STRATEGY.test(strategy))
    fail(
      `${full} no declara la estrategia de ramas, o no se pudo leer: define la custom property branching (tbd|gitflow)${strategy ? `; valor actual: ${strategy}` : ''}`,
    );

  core.setOutput('strategy', strategy);
  core.setOutput('source', source);
  core.info(`Estrategia de ramas: ${strategy} (${source})`);
}

run(main);
