import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec, getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { requireMacOS } from '@platform-actions/lib/apple';
import { int, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

const TEMP = process.env.RUNNER_TEMP ?? tmpdir();

async function searchList(): Promise<string[]> {
  const r = await getExecOutput('security', ['list-keychains', '-d', 'user'], { silent: true });
  return r.stdout
    .split('\n')
    .map((l) => l.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
}

async function setSearchList(keychains: string[]): Promise<void> {
  await exec('security', ['list-keychains', '-d', 'user', '-s', ...keychains], { silent: true });
}

async function setup(): Promise<void> {
  requireMacOS('keychain-import');
  const path = str('p12-path');
  const b64 = core.getInput('p12-base64');
  const password = core.getInput('p12-password', { required: true });
  const timeout = int('lock-timeout-seconds', 300, 86_400);
  core.setSecret(password);
  if (b64) core.setSecret(b64);
  if (!!path === !!b64) fail('Indica p12-path o p12-base64 (uno de los dos)');

  const id = randomBytes(8).toString('hex');
  let p12 = path ? resolve(path) : '';
  if (b64) {
    p12 = join(TEMP, `keychain-import-${id}.p12`);
    writeFileSync(p12, Buffer.from(b64, 'base64'), { mode: 0o600 });
    core.saveState('p12-temp', p12);
  }
  if (!existsSync(p12)) fail(`No existe el archivo .p12: ${p12}`);

  const keychain = join(TEMP, `ci-signing-${id}.keychain-db`);
  const kcPass = randomBytes(32).toString('base64url');
  core.setSecret(kcPass);
  core.saveState('keychain-path', keychain);

  try {
    await exec('security', ['create-keychain', '-p', kcPass, keychain], { silent: true });
    await exec('security', ['set-keychain-settings', '-lut', String(timeout), keychain]);
    await exec('security', ['unlock-keychain', '-p', kcPass, keychain], { silent: true });
    const current = (await searchList()).filter((k) => resolve(k) !== resolve(keychain));
    await setSearchList([keychain, ...current]);
    await exec(
      'security',
      [
        'import',
        p12,
        '-k',
        keychain,
        '-P',
        password,
        '-f',
        'pkcs12',
        '-T',
        '/usr/bin/codesign',
        '-T',
        '/usr/bin/security',
      ],
      { silent: true },
    );
    await exec(
      'security',
      ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', kcPass, keychain],
      { silent: true },
    );
  } finally {
    if (b64) rmSync(p12, { force: true });
  }

  const ids = await getExecOutput('security', ['find-identity', '-v', '-p', 'codesigning', keychain]);
  const count = Number(ids.stdout.match(/(\d+) valid identities found/)?.[1] ?? 0);
  if (count === 0) fail('El .p12 no contiene una identidad de firma válida (certificado + llave privada)');

  core.setOutput('keychain-path', keychain);
  core.setOutput('identities', String(count));
  core.exportVariable('KEYCHAIN_PATH', keychain);
  core.info(`Keychain temporal listo con ${count} identidad(es): ${keychain}`);
}

async function cleanup(): Promise<void> {
  const tmp = core.getState('p12-temp');
  if (tmp) rmSync(tmp, { force: true });
  const keychain = core.getState('keychain-path');
  if (!keychain) return;
  try {
    const rest = (await searchList()).filter((k) => resolve(k) !== resolve(keychain));
    await setSearchList(rest);
  } catch (e) {
    log.warn(`No se pudo retirar el keychain del search list: ${e instanceof Error ? e.message : String(e)}`);
  }
  await exec('security', ['delete-keychain', keychain], { ignoreReturnCode: true, silent: true });
  rmSync(keychain, { force: true });
  core.info(`Keychain temporal eliminado: ${keychain}`);
}

if (core.getState('is-post') === 'true') {
  run(cleanup);
} else {
  core.saveState('is-post', 'true');
  run(setup);
}
