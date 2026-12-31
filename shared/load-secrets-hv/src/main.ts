import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { bool } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { masks, render, safePath } from '@platform-actions/lib/secrets';
import { skipTlsVerify, vaultUrl } from '@platform-actions/lib/vault';

import { checkPath, parseHvFile, plan, table, type HvGroup } from './plan.js';
import { readPath, revoke } from './vault.js';

function exportSecret(env: string, raw: string, s: HvGroup['secrets'][number], workspace: string, base: string): void {
  for (const m of masks(raw)) core.setSecret(m);
  const value = render(raw, s.output);
  if (s.output?.type === 'file') {
    const path = safePath(workspace, base, s.output.filename!);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value, { mode: 0o600 });
    core.exportVariable(env, s.output.filename!);
    return;
  }
  const text = value as string;
  for (const m of masks(text)) core.setSecret(m);
  core.exportVariable(env, text);
}

async function revokeToken(url: string, token: string): Promise<void> {
  if (!token || !url || !bool('revoke-token')) return;
  const why = await revoke(url, token);
  if (why) core.warning(`No se pudo revocar el token de Vault (${why}): vence con su TTL`);
}

async function main(): Promise<void> {
  const files = core
    .getInput('config-files', { required: true })
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!files.length) fail('config-files no tiene archivos');
  skipTlsVerify(bool('tls-skip-verify'), log.warn);
  const token = core.getInput('vault-token');
  if (token) core.setSecret(token);
  const u = vaultUrl(core.getInput('vault-url'));
  const url = 'url' in u ? u.url : '';
  const base = core.getInput('working-directory') || '.';
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  let groups: HvGroup[];
  let prefix: string;
  try {
    prefix = checkPath(core.getInput('vault-prefix', { required: true }), 'vault-prefix');
    groups = plan(
      files.map((file) => {
        if (!existsSync(file)) throw new Error(`No existe ${file}`);
        return { file, config: parseHvFile(readFileSync(file, 'utf8'), file) };
      }),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  if (!groups.length) {
    log.skip('Sin secretos de HashiCorp Vault declarados');
    await revokeToken(url, token);
    return;
  }

  const authError = !token
    ? 'no hay token de Vault (ver el aviso del paso HashiCorp Vault login)'
    : 'error' in u
      ? u.error
      : '';

  const loaded: [string, string][] = [];
  let failed = 0;
  for (const g of groups) {
    const where = `${prefix}/${g.path}`;
    const envs = g.secrets.map((s) => s.env).join(', ');
    if (authError) {
      failed++;
      core.warning(`No se cargaron ${envs} de ${where}: ${authError}`);
      continue;
    }
    log.info(`Leyendo ${where} (${envs})`);
    const r = await readPath(url, prefix, g.path, token);
    if ('error' in r) {
      failed++;
      if (r.error === 'not-found')
        core.warning(`El path ${where} no existe en Vault: no se cargaron ${envs}. Se continúa con el siguiente.`);
      else if (r.error === 'forbidden')
        core.warning(
          `El AppRole no tiene permiso para leer ${where} (revisa su política): no se cargaron ${envs}. Se continúa con el siguiente.`,
        );
      else
        core.warning(
          `Falló la lectura de ${where} (${r.detail}): no se cargaron ${envs}. Se continúa con el siguiente.`,
        );
      continue;
    }
    const ok: string[] = [];
    let partial = false;
    for (const s of g.secrets) {
      const value = r.data[s.key];
      if (value === undefined || value === null) {
        partial = true;
        core.warning(`La key ${s.key} no existe en ${where}: no se cargó ${s.env}. Se continúa con el siguiente.`);
        continue;
      }
      exportSecret(s.env, typeof value === 'string' ? value : JSON.stringify(value), s, workspace, base);
      ok.push(s.env);
    }
    if (partial) failed++;
    if (ok.length) loaded.push([g.path, ok.join(', ')]);
  }

  if (loaded.length) {
    log.ok(`Secretos de HashiCorp Vault cargados (${prefix}):`);
    for (const line of table(loaded)) core.info(line);
  } else log.warn(`No se cargó ningún secreto de HashiCorp Vault (${prefix})`);
  if (failed) log.warn(`${failed} path(s) de Vault sin cargar completos: el job continúa sin esas variables`);
  await revokeToken(url, token);
  core.setOutput('names', loaded.flatMap(([, v]) => v.split(', ')).join(','));
}

run(main);
