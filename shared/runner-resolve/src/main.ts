import { existsSync, readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { parseRunnerCatalog, resolveRunners, RUNNER_KINDS } from '@platform-actions/lib/runners';

async function main(): Promise<void> {
  const file = str('catalog', { required: true });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  let props: Record<string, unknown>;
  try {
    props = JSON.parse(str('properties', { required: true })) as Record<string, unknown>;
  } catch {
    fail('properties no es un JSON válido');
  }
  const dominio = str('dominio', { pattern: /^[a-z-]{1,20}$/ });
  const environment = str('environment', { pattern: /^[a-z-]{1,20}$/ });
  const workflow = str('workflow', { pattern: /^[a-z-]{1,20}$/ });
  if (!existsSync(file)) fail(`No existe el catálogo ${file}`);
  const res = resolveRunners(parseRunnerCatalog(readFileSync(file, 'utf8'), file), repo, {
    ...props,
    ...(dominio ? { dominio } : {}),
    ...(environment ? { environment } : {}),
    ...(workflow ? { workflow } : {}),
  });
  for (const kind of RUNNER_KINDS) {
    core.setOutput(kind, res[kind].label);
    log.ok(`Runner ${kind}: ${res[kind].label} (${res[kind].reason})`);
  }
}

run(main);
