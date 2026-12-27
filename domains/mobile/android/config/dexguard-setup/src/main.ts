import { createHash, randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { choice, str } from '@platform-actions/lib/inputs';

import { removeProps, upsertProps } from './props.js';

const TEMP = process.env.RUNNER_TEMP ?? tmpdir();
const GRADLE_PROPS = join(process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle'), 'gradle.properties');
const MAVEN_KEYS = ['GUARDSQUARE_MAVEN_USERNAME', 'GUARDSQUARE_MAVEN_PASSWORD'];

function secret(name: string): string {
  const v = core.getInput(name);
  if (v) core.setSecret(v);
  return v;
}

async function download(url: string, dest: string): Promise<string> {
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(600_000) });
  if (!r.ok || !r.body) fail(`Descarga de DexGuard falló: HTTP ${r.status}`);
  const hash = createHash('sha256');
  const body = Readable.fromWeb(r.body as import('node:stream/web').ReadableStream);
  body.on('data', (c: Buffer) => hash.update(c));
  await pipeline(body, createWriteStream(dest, { mode: 0o600 }));
  return hash.digest('hex');
}

async function distribution(id: string): Promise<void> {
  const url = secret('distribution-url');
  const expected = str('distribution-sha256', { required: true, pattern: /^[0-9a-fA-F]{64}$/ }).toLowerCase();
  if (!url.startsWith('https://')) fail('distribution-url debe ser HTTPS');
  const workspace = resolve(process.env.GITHUB_WORKSPACE ?? '.');
  const dest = resolve(workspace, str('destination', { required: true }));
  if (!/dexguard/i.test(basename(dest))) fail('El nombre de la carpeta destination debe contener "dexguard"');
  if (dest === workspace || dest === homedir()) fail('destination no puede ser el workspace ni el home');

  const zip = join(TEMP, `dexguard-${id}.zip`);
  const extract = join(TEMP, `dexguard-${id}`);
  try {
    const actual = await download(url, zip);
    if (actual !== expected) fail(`sha256 del zip no coincide (esperado ${expected}, obtenido ${actual})`);
    mkdirSync(extract, { recursive: true });
    if ((await exec('unzip', ['-q', zip, '-d', extract], { ignoreReturnCode: true })) !== 0)
      fail('No se pudo extraer el zip');
    const entries = readdirSync(extract).filter((e) => !e.startsWith('__MACOSX'));
    const [only] = entries;
    const root =
      only && entries.length === 1 && statSync(join(extract, only)).isDirectory() ? join(extract, only) : extract;
    if (!existsSync(join(root, 'lib'))) fail('El zip no tiene la estructura de DexGuard (falta lib/)');
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(resolve(dest, '..'), { recursive: true });
    if ((await exec('cp', ['-R', `${root}/.`, dest], { ignoreReturnCode: true })) !== 0)
      fail(`No se pudo copiar a ${dest}`);
  } finally {
    rmSync(zip, { force: true });
    rmSync(extract, { recursive: true, force: true });
  }
  core.saveState('dexguard-home', dest);
  core.setOutput('dexguard-home', dest);
  core.exportVariable('DEXGUARD_HOME', dest);
  core.info(`DexGuard instalado en ${dest}`);
}

function gradlePlugin(id: string): void {
  const user = secret('maven-username');
  const pass = secret('maven-password');
  const key = secret('ssh-key');
  const knownHosts = core.getInput('known-hosts');
  if (!user || !pass) fail('El modo gradle-plugin requiere maven-username y maven-password');

  mkdirSync(resolve(GRADLE_PROPS, '..'), { recursive: true });
  const current = existsSync(GRADLE_PROPS) ? readFileSync(GRADLE_PROPS, 'utf8') : '';
  core.saveState('gradle-props', 'true');
  writeFileSync(
    GRADLE_PROPS,
    upsertProps(current, { GUARDSQUARE_MAVEN_USERNAME: user, GUARDSQUARE_MAVEN_PASSWORD: pass }),
    {
      mode: 0o600,
    },
  );
  core.info(`Credenciales de Guardsquare escritas en ${GRADLE_PROPS}`);

  if (key) {
    if (!knownHosts.trim()) fail('ssh-key requiere known-hosts');
    const dir = join(TEMP, `guardsquare-ssh-${id}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    core.saveState('ssh-dir', dir);
    const keyFile = join(dir, 'id');
    const hostsFile = join(dir, 'known_hosts');
    writeFileSync(keyFile, `${key.replace(/\r/g, '').trim()}\n`, { mode: 0o600 });
    writeFileSync(hostsFile, `${knownHosts.trim()}\n`, { mode: 0o600 });
    core.exportVariable(
      'GIT_SSH_COMMAND',
      `ssh -i "${keyFile}" -o IdentitiesOnly=yes -o UserKnownHostsFile="${hostsFile}" -o StrictHostKeyChecking=yes`,
    );
    core.info('Llave SSH de Guardsquare lista (GIT_SSH_COMMAND con known_hosts explícito)');
  }
}

async function setup(): Promise<void> {
  const mode = choice('mode', ['distribution', 'gradle-plugin'] as const);
  const id = randomBytes(6).toString('hex');
  if (mode === 'distribution') await distribution(id);
  else gradlePlugin(id);
}

async function post(): Promise<void> {
  if (core.getState('gradle-props') === 'true' && existsSync(GRADLE_PROPS)) {
    writeFileSync(GRADLE_PROPS, removeProps(readFileSync(GRADLE_PROPS, 'utf8'), MAVEN_KEYS));
    core.info(`Credenciales de Guardsquare retiradas de ${GRADLE_PROPS}`);
  }
  for (const s of ['ssh-dir', 'dexguard-home']) {
    const p = core.getState(s);
    if (p) {
      rmSync(p, { recursive: true, force: true });
      core.info(`Eliminado: ${p}`);
    }
  }
}

if (core.getState('is-post') === 'true') {
  run(post);
} else {
  core.saveState('is-post', 'true');
  run(setup);
}
