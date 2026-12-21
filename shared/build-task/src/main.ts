import { readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo } from '@platform-actions/lib/github';
import { choice, str } from '@platform-actions/lib/inputs';
import { repoProperties } from '@platform-actions/lib/ownership';

import { defaultTask, ENVIRONMENTS, normalize, parseAllowlist, rejection } from './allowlist.js';

async function main(): Promise<void> {
  const name = str('stack', { required: true, pattern: /^[a-z][a-z0-9-]*$/ });
  const environment = choice('environment', ENVIRONMENTS);
  const input = normalize(core.getInput('task'));
  const stack = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'))[name];
  if (!stack) fail(`allowlist.yml no tiene el stack ${name}`);

  const { owner, repo } = splitRepo(workflowRepo());
  const gh = client(str('github-token', { required: true }));
  const tribu = (await repoProperties(gh, owner, repo)).tribu ?? '';
  const fallback = defaultTask(stack, environment);
  const task = input || fallback;
  if (!task) fail(`allowlist.yml no define un task por defecto de ${name} para ${environment}`);
  const reason = rejection(stack.tasks, { task, environment, tribu, repo });
  const shown = JSON.stringify(task);
  if (reason)
    fail(
      `build-task ${shown} ${reason}. Pide el cambio a DevSecOps en platform-actions/shared/build-task/allowlist.yml`,
    );

  core.setOutput('task', task);
  core.setOutput('default', fallback);
  core.info(`build-task permitido: ${shown} · ${environment} · tribu ${tribu || 'sin definir'} · ${repo}`);
  await core.summary
    .addRaw(
      `build-task permitido en ${environment}: \`${task}\`${input ? '' : ' (por defecto, la app no envió ninguno)'}`,
      true,
    )
    .write();
}

run(main);
