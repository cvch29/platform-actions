import { readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, splitRepo } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';
import { repoProperties } from '@platform-actions/lib/ownership';
import { findRelease, releaseAsset } from '@platform-actions/lib/releases';

import { defaultTask, ENVIRONMENTS, normalize, parseAllowlist, rejection } from './allowlist.js';
import { certifiedTask } from './certified.js';

async function main(): Promise<void> {
  const name = str('stack', { required: true, pattern: /^[a-z][a-z0-9-]*$/ });
  const environment = choice('environment', ENVIRONMENTS);
  const input = normalize(core.getInput('task'));
  const stack = parseAllowlist(readFileSync(new URL('../allowlist.yml', import.meta.url), 'utf8'))[name];
  if (!stack) fail(`allowlist.yml no tiene el stack ${name}`);

  const { owner, repo } = splitRepo(workflowRepo());
  const gh = client(str('github-token', { required: true }));
  const vertical = (await repoProperties(gh, owner, repo)).cp_vertical ?? '';
  const fallback = defaultTask(stack, environment);
  const task = input || fallback;
  if (!task) fail(`allowlist.yml no define un task por defecto de ${name} para ${environment}`);
  const reason = rejection(stack.tasks, { task, environment, vertical, repo });
  const shown = JSON.stringify(task);
  if (reason)
    fail(
      `build-task ${shown} ${reason}. Pide el cambio a DevSecOps en platform-actions/shared/build-task/allowlist.yml`,
    );

  if (environment === 'produccion') {
    const tag = str('certified-tag', {
      required: true,
      pattern: RX.rcTag,
      message: 'certified-tag debe ser vX.Y.Z-rc.N',
    });
    const file = str('certified-file', { required: true, pattern: /^build-info-[a-z]+\.json$/ });
    const release = await findRelease(gh, owner, repo, tag);
    const certified = certifiedTask(release && (await releaseAsset(gh, owner, repo, release, file)), file);
    if (!certified)
      core.warning(
        `${tag} no registra su build-task en ${file}: se compara con el task por defecto ${JSON.stringify(fallback)}`,
      );
    if (task !== (certified ?? fallback))
      fail(
        `QA certificó ${tag} con ${JSON.stringify(certified ?? fallback)} y prod usaría ${shown}: envía el mismo task en release y prod`,
      );
  }

  core.setOutput('task', task);
  core.info(`build-task permitido: ${shown} · ${environment} · vertical ${vertical || 'sin definir'} · ${repo}`);
  await core.summary
    .addRaw(
      `build-task permitido en ${environment}: \`${task}\`${input ? '' : ' (por defecto, la app no envió ninguno)'}`,
      true,
    )
    .write();
}

run(main);
