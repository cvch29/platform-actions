import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { bool, list, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { ECOSYSTEM_IDS, ECOSYSTEMS } from './ecosystems/index.js';
import type { Context, Ecosystem } from './ecosystems/types.js';
import {
  checkRepo,
  checkUrl,
  isHttp,
  mergeNetrc,
  PROVIDERS,
  repoFor,
  repoUrl,
  secretsToMask,
  supports,
  type Provider,
} from './providers.js';

const OUTPUTS = ['maven-url', 'npm-registry', 'pip-index-url', 'go-proxy', 'spm-registry'];

function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o600 });
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

async function main(): Promise<void> {
  for (const o of OUTPUTS) core.setOutput(o, '');
  core.setOutput('configured', 'false');
  const provider = core.getInput('provider') || 'none';
  if (provider === 'none') {
    core.info('provider none: se usan los registries públicos');
    return;
  }
  if (!(PROVIDERS as readonly string[]).includes(provider)) fail(`provider debe ser ${PROVIDERS.join(' | ')} | none`);
  const p = provider as Provider;
  const allowHttp = bool('allow-http');
  const base = guard(() =>
    checkUrl(p, str('url', { required: true, message: 'url es obligatoria con provider' }), allowHttp),
  );
  if (isHttp(base))
    log.warn(
      `Registro de artefactos por http (${base}): las credenciales viajan sin cifrar. Excepción temporal (ARTIFACT_ALLOW_HTTP); pasar a https`,
    );
  const repository = guard(() =>
    checkRepo('repository', str('repository', { required: true, message: 'repository es obligatorio con provider' })),
  );
  const username = process.env.ARTIFACT_USERNAME ?? '';
  const password = process.env.ARTIFACT_PASSWORD ?? '';
  if (!username || !password) fail('ARTIFACT_USERNAME y ARTIFACT_PASSWORD son obligatorios en el entorno con provider');
  for (const m of secretsToMask(username, password)) core.setSecret(m);

  const wd = resolve(process.env.GITHUB_WORKSPACE ?? process.cwd(), core.getInput('working-directory') || '.');
  const wanted = core.getInput('technology') || 'auto';
  let active: Ecosystem[];
  if (wanted === 'auto') {
    const probe = {
      has: (f: string) => existsSync(join(wd, f)),
      list: (d: string) => (existsSync(join(wd, d)) ? readdirSync(join(wd, d)) : []),
    };
    active = ECOSYSTEMS.filter((e) => e.detect(probe));
  } else {
    const ids = list(wanted);
    for (const id of ids)
      if (!(ECOSYSTEM_IDS as readonly string[]).includes(id))
        fail(`technology: ${id} no soportado (${ECOSYSTEM_IDS.join(' ')} | auto)`);
    active = ECOSYSTEMS.filter((e) => ids.includes(e.id));
  }
  if (!active.length) {
    log.skip(`No se detectó ningún ecosistema en ${wd}: no se configuró nada`);
    return;
  }
  for (const e of active.filter((x) => !supports(p, x.id)))
    log.skip(`${p} no soporta ${e.id}: se omite y esas dependencias se resuelven como las define el proyecto`);
  active = active.filter((e) => supports(p, e.id));
  if (!active.length) {
    log.skip(`Ningún ecosistema de ${wd} es compatible con ${p}: no se configuró nada`);
    return;
  }

  const netrcHosts = new Set<string>();
  const ctx: Context = {
    provider: p,
    username,
    password,
    home: homedir(),
    enforce: bool('enforce'),
    repository,
    url: (kind, repo) => guard(() => repoUrl(p, base, kind, repoFor(repo, kind))),
    write,
    read,
    netrc: (url) => netrcHosts.add(new URL(url).host),
    exportVariable: (name, value) => core.exportVariable(name, value),
  };

  const rows: string[][] = [];
  for (const eco of active) {
    const r = guard(() => eco.configure(ctx));
    if (r.output) core.setOutput(...r.output);
    rows.push([eco.id, r.url, r.where]);
  }

  if (netrcHosts.size) {
    const path = join(ctx.home, '.netrc');
    let content = read(path);
    for (const h of netrcHosts) content = mergeNetrc(content, h, username, password);
    write(path, content);
  }

  core.setOutput('configured', 'true');
  core.setOutput('ecosystems', active.map((e) => e.id).join(' '));
  core.info(`Registro de artefactos · ${p}`);
  for (const [eco, url, conf] of rows) core.info(`  ${eco}  ${url}  ${conf}`);
}

run(main);
