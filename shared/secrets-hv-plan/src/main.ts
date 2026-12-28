import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';

import { parseHvFile, plan } from './plan.js';

async function main(): Promise<void> {
  const files = core
    .getInput('config-files', { required: true })
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!files.length) fail('config-files no tiene archivos');
  let p;
  try {
    p = plan(
      files.map((file) => {
        if (!existsSync(file)) throw new Error(`No existe ${file}`);
        return { file, config: parseHvFile(readFileSync(file, 'utf8'), file) };
      }),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const dir = join(process.env.RUNNER_TEMP ?? process.cwd(), 'secrets-hv-plan');
  mkdirSync(dir, { recursive: true });
  p.groups.forEach((g, i) => {
    const out = join(dir, `path-${i + 1}.yml`);
    const doc = { apiVersion: 'platform/v1', type: p.type, vault: { path: g.path }, secrets: g.secrets };
    writeFileSync(out, JSON.stringify(doc, null, 2));
    core.setOutput(`file-${i + 1}`, out);
    core.info(`Vault ${g.path}: ${g.secrets.map((s) => s.env).join(', ')}`);
  });
  core.setOutput('paths', String(p.groups.length));
  core.info(`${p.groups.reduce((n, g) => n + g.secrets.length, 0)} secreto(s) de ${p.groups.length} path(s) de Vault`);
}

run(main);
