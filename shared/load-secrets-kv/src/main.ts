import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { bool, str } from '@platform-actions/lib/inputs';

import { classifyAzError, masks, parseKvFile, plan, render, safePath, type AzError } from './config.js';

type Read = { value: string } | { error: Exclude<AzError, 'other'> };

async function readSecret(vault: string, name: string): Promise<Read> {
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
  if (r.exitCode === 0) return { value: JSON.parse(r.stdout) as string };
  const error = classifyAzError(r.stderr);
  if (error !== 'other') return { error };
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

  const missing: { env: string; vault: string; name: string }[] = [];
  const rows: string[][] = [];
  const skipped = new Map<string, { reason: 'vault-missing' | 'forbidden'; envs: string[] }>();
  for (const s of p.secrets) {
    const skip = skipped.get(s.vault);
    if (skip) {
      skip.envs.push(s.env);
      continue;
    }
    const read = await readSecret(s.vault, s.name);
    if ('error' in read) {
      if (read.error === 'secret-missing') missing.push({ env: s.env, vault: s.vault, name: s.name });
      else skipped.set(s.vault, { reason: read.error, envs: [s.env] });
      continue;
    }
    const raw = read.value;
    for (const m of masks(raw)) core.setSecret(m);
    const value = render(raw, s.output);
    if (s.output?.type === 'file') {
      const path = safePath(workspace, base, s.output.filename!);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, value, { mode: 0o600 });
      core.exportVariable(s.env, s.output.filename!);
      rows.push([s.env, `${s.vault}/${s.name}`, `archivo ${s.output.filename}`]);
    } else {
      const text = value as string;
      for (const m of masks(text)) core.setSecret(m);
      core.exportVariable(s.env, text);
      rows.push([s.env, `${s.vault}/${s.name}`, 'texto']);
    }
  }
  if (missing.length && failOnMissing)
    fail(`No existen en Key Vault: ${missing.map((m) => `${m.env} (${m.vault}/${m.name})`).join(', ')}`);
  for (const [vault, { reason, envs }] of skipped) {
    const why =
      reason === 'vault-missing'
        ? `El Key Vault ${vault} no existe (su nombre no resuelve en DNS)`
        : `La identidad no tiene permiso para leer secretos de ${vault} (rol Key Vault Secrets User)`;
    core.warning(`${why}: no se cargaron ${envs.join(', ')}. Se continúa con el siguiente.`);
  }
  for (const m of missing)
    core.warning(
      `El secreto ${m.vault}/${m.name} no existe en el Key Vault: no se cargó ${m.env}. Se continúa con el siguiente.`,
    );
  if (skipped.size || missing.length) {
    await core.summary
      .addHeading(`Secretos de Key Vault sin cargar (${environment})`, 3)
      .addTable([
        ['Origen', 'Resultado', 'Variables'].map((data) => ({ data, header: true })),
        ...[...skipped].map(([v, { reason, envs }]) => [
          v,
          reason === 'vault-missing' ? 'Key Vault no existe' : 'sin permiso',
          envs.join(', '),
        ]),
        ...missing.map((m) => [`${m.vault}/${m.name}`, 'secreto no existe', m.env]),
      ])
      .write();
  }
  core.setOutput('names', rows.map((r) => r[0]).join(','));
  core.info(`Secretos · ${environment} · Key Vault ${p.vaults.join(', ') || '—'}`);
  for (const [env, name, out] of rows) core.info(`  ${env} ← ${name} (${out})`);
  core.info(`${rows.length} secreto(s) de ${p.vaults.length} Key Vault(s) (${environment})`);
}

run(main);
