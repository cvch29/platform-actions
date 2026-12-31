import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { serviceProfile, type FileReader } from '@platform-actions/lib/framework';
import { log } from '@platform-actions/lib/log';

import { summaryRows } from './summary.js';

export function repoReader(dir: string): FileReader {
  return {
    read: (path) => {
      try {
        return readFileSync(join(dir, path), 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}

async function main(): Promise<void> {
  const stack = core.getInput('stack', { required: true });
  const wd = core.getInput('working-directory') || '.';
  if (!/^[a-z-]{2,20}$/.test(stack)) return fail('stack inválido');
  if (!/^[A-Za-z0-9._/-]+$/.test(wd) || wd.includes('..')) return fail('working-directory inválido');

  const p = serviceProfile(stack, repoReader(resolve(wd)));
  for (const w of p.warnings) core.warning(`${p.config || 'configuración'}: ${w}`);
  if (['java', 'nodejs', 'golang'].includes(stack) && !p.framework) {
    log.warn(`No se reconoció el framework del servicio (${stack}): las rutas de health y OpenAPI quedan vacías`);
  }

  core.setOutput('framework', p.framework);
  core.setOutput('readiness-path', p.readinessPath);
  core.setOutput('liveness-path', p.livenessPath);
  core.setOutput('openapi-path', p.openapiPath);
  core.setOutput('port-env', p.portEnv);
  core.setOutput('openapi-file', p.openapiFile);
  core.setOutput('config', p.config);
  log.ok(
    `Perfil ${stack}: framework ${p.framework || '—'} · readiness ${p.readinessPath || '—'} · liveness ${p.livenessPath || '—'} · OpenAPI ${p.openapiPath || p.openapiFile || '—'}`,
  );
  if (core.getInput('summary') === 'false' || !p.framework) return;

  await core.summary
    .addHeading('Perfil del servicio', 3)
    .addTable([['Dato', 'Valor'].map((data) => ({ data, header: true })), ...summaryRows(p)])
    .write();
}

run(main);
