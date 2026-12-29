import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { bool, list, str } from '@platform-actions/lib/inputs';

import {
  GITHUB_GRADLE_INIT,
  GRADLE_INIT,
  isPlatformMavenSettings,
  isPlatformNpmrc,
  stripPlatformProperties,
} from './cleanup.js';
import { ECOSYSTEM_IDS, ECOSYSTEMS, SKIP_DIRS } from './ecosystems/index.js';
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
const posix = (p: string) => p.split('\\').join('/');

function walk(root: string, dir = root, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(root, full, out);
    } else if (e.isFile()) out.push(posix(relative(root, full)));
  }
  return out;
}

function enforceRepo(wd: string, active: readonly Ecosystem[]): string[][] {
  const rows: string[][] = [];
  const note = (file: string, what: string) => {
    core.warning(`${what}: lo configura la plataforma (setup-artifact-registry). Quítalo del repositorio.`, {
      file: posix(relative(process.env.GITHUB_WORKSPACE ?? wd, join(wd, file))),
    });
    rows.push([file, what]);
  };
  for (const file of walk(wd)) {
    const name = file.split('/').pop()!;
    for (const eco of active) {
      const rule = eco.enforce?.(file, name);
      if (!rule) continue;
      const path = join(wd, file);
      if ('remove' in rule) {
        rmSync(path, { force: true });
        note(file, rule.remove);
      } else {
        const r = rule.clean(readFileSync(path, 'utf8'));
        if (r.removed.length) {
          writeFileSync(path, r.text);
          note(file, `se quitó ${r.removed.join(', ')}`);
        }
      }
      break;
    }
  }
  return rows;
}

function cleanPlatformConfig(): void {
  const home = homedir();
  const cleaned: string[] = [];
  const settings = join(home, '.m2', 'settings.xml');
  const npmrcPath = join(home, '.npmrc');
  const props = join(home, '.gradle', 'gradle.properties');
  if (isPlatformMavenSettings(read(settings))) {
    rmSync(settings, { force: true });
    cleaned.push('~/.m2/settings.xml');
  }
  for (const init of [GRADLE_INIT, GITHUB_GRADLE_INIT]) {
    if (existsSync(join(home, init))) {
      rmSync(join(home, init), { force: true });
      cleaned.push(`~/${init}`);
    }
  }
  if (existsSync(props)) {
    const current = read(props);
    const stripped = stripPlatformProperties(current);
    if (stripped !== current) {
      writeFileSync(props, stripped, { mode: 0o600 });
      cleaned.push('~/.gradle/gradle.properties');
    }
  }
  if (isPlatformNpmrc(read(npmrcPath))) {
    rmSync(npmrcPath, { force: true });
    cleaned.push('~/.npmrc');
  }
  if (cleaned.length) core.info(`Configuración anterior de la plataforma eliminada: ${cleaned.join(', ')}`);
}

async function main(): Promise<void> {
  for (const o of OUTPUTS) core.setOutput(o, '');
  core.setOutput('configured', 'false');
  core.setOutput('enforced', '0');
  const provider = core.getInput('provider') || 'none';
  cleanPlatformConfig();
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
    core.warning(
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
      if (!ECOSYSTEM_IDS.includes(id)) fail(`technology: ${id} no soportado (${ECOSYSTEM_IDS.join(' ')} | auto)`);
    active = ECOSYSTEMS.filter((e) => ids.includes(e.id));
  }
  if (!active.length) {
    core.warning(`No se detectó ningún ecosistema en ${wd}: no se configuró nada`);
    return;
  }
  for (const e of active.filter((x) => !supports(p, x.id)))
    core.warning(`${p} no soporta ${e.id}: se omite y esas dependencias se resuelven como las define el proyecto`);
  active = active.filter((e) => supports(p, e.id));
  if (!active.length) {
    core.warning(`Ningún ecosistema de ${wd} es compatible con ${p}: no se configuró nada`);
    return;
  }

  const enforce = bool('enforce');
  const enforced = enforce ? enforceRepo(wd, active) : [];

  const netrcHosts = new Set<string>();
  const ctx: Context = {
    provider: p,
    username,
    password,
    home: homedir(),
    enforce,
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
  core.setOutput('enforced', String(enforced.length));
  if (enforced.length)
    core.summary.addHeading('Configuración de repositorios eliminada del repo', 4).addTable([
      [
        { data: 'Archivo', header: true },
        { data: 'Cambio', header: true },
      ],
      ...enforced,
    ]);
  await core.summary
    .addHeading(`Registro de artefactos · ${p}`, 3)
    .addTable([
      [
        { data: 'Ecosistema', header: true },
        { data: 'URL', header: true },
        { data: 'Configuración', header: true },
      ],
      ...rows,
    ])
    .write();
}

run(main);
