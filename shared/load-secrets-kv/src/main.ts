import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { bool, str } from '@platform-actions/lib/inputs';

import { masks, parseKvFile, plan, render, safePath } from './config.js';

async function readSecret(vault: string, name: string): Promise<string | null> {
  const r = await getExecOutput(
    'az',
    [
      'keyvault',
      'secret',
      'show',
      '--vault-name',
      vault,
      '--name',
      name,
      '--query',
      'value',
      '-o',
      'json',
      '--only-show-errors',
    ],
    { silent: true, ignoreReturnCode: true },
  );
  if (r.exitCode === 0) return JSON.parse(r.stdout) as string;
  if (/SecretNotFound|not found/i.test(r.stderr)) return null;
  fail(
    `No se pudo leer ${name} de ${vault}: ${r.stderr.trim().split('\n').pop() || 'error de az'} (¿azure-login y rol Key Vault Secrets User?)`,
  );
}

async function main(): Promise<void> {
  const environment = str('environment', { required: true, pattern: /^[a-z][a-z0-9-]{0,39}$/ });
  const base = core.getInput('working-directory') || '.';
  const failOnMissing = bool('fail-on-missing');
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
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
        return { file, config: parseKvFile(readFileSync(file, 'utf8'), file) };
      }),
      environment,
      core.getInput('key-vault'),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }

  const missing: string[] = [];
  const rows: string[][] = [];
  for (const s of p.secrets) {
    const raw = await readSecret(p.vault, s.name);
    if (raw === null) {
      missing.push(`${s.env} (${s.name})`);
      continue;
    }
    for (const m of masks(raw)) core.setSecret(m);
    const value = render(raw, s.output);
    if (s.output?.type === 'file') {
      const path = safePath(workspace, base, s.output.filename!);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, value, { mode: 0o600 });
      core.exportVariable(s.env, s.output.filename!);
      rows.push([s.env, s.name, `archivo ${s.output.filename}`]);
    } else {
      const text = value as string;
      for (const m of masks(text)) core.setSecret(m);
      core.exportVariable(s.env, text);
      rows.push([s.env, s.name, 'texto']);
    }
  }
  if (missing.length) {
    const msg = `No existen en ${p.vault}: ${missing.join(', ')}`;
    if (failOnMissing) fail(msg);
    core.warning(msg);
  }
  core.setOutput('names', rows.map((r) => r[0]).join(','));
  await core.summary
    .addHeading(`Secretos · ${environment} · Key Vault ${p.vault}`, 3)
    .addTable([
      [
        { data: 'Variable', header: true },
        { data: 'Secreto', header: true },
        { data: 'Salida', header: true },
      ],
      ...rows,
    ])
    .write();
  core.info(`${rows.length} secreto(s) de ${p.vault} (${environment})`);
}

run(main);
