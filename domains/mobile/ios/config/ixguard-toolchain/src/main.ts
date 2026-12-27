import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX, requireMacOS, xcodeContainer } from '@platform-actions/lib/apple';
import { str } from '@platform-actions/lib/inputs';

import { RUBY } from './ruby.js';

async function main(): Promise<void> {
  requireMacOS('ixguard-toolchain');
  const cwd = resolve(str('working-directory') || '.');
  if (!existsSync(cwd)) fail(`No existe working-directory: ${cwd}`);
  const [kind, container] = xcodeContainer(cwd, str('workspace'), str('project'));
  const scheme = str('scheme', { required: true, pattern: APPLE_RX.name });
  const target = str('target', { required: true, pattern: APPLE_RX.name });
  const script = str('process-script', { required: true });
  const toolchain = str('toolchain-id', { required: true, pattern: /^[A-Za-z0-9._-]+$/ });
  if (/["\n\r]/.test(script)) fail('process-script no puede tener comillas ni saltos de línea');

  const expanded = script.replace(/^~(?=\/)/, homedir());
  if (!existsSync(expanded))
    core.warning(`No existe ${expanded}: instala iXGuard (ios/config/ixguard-install) antes de archivar`);

  const dir = process.env.RUNNER_TEMP ?? tmpdir();
  const id = randomBytes(6).toString('hex');
  const rb = join(dir, `ixguard-toolchain-${id}.rb`);
  const request = join(dir, `ixguard-toolchain-${id}.json`);
  writeFileSync(rb, RUBY);
  writeFileSync(
    request,
    JSON.stringify({
      workspace: kind === '-workspace' ? resolve(cwd, container) : '',
      project: kind === '-project' ? resolve(cwd, container) : '',
      scheme,
      target,
      script,
    }),
  );
  try {
    const code = await exec('ruby', [rb, request], { cwd, ignoreReturnCode: true });
    if (code === 2) fail('Falta la gem xcodeproj en el runner (gem install xcodeproj o instalar CocoaPods)');
    if (code !== 0) fail(`No se pudo configurar la post-action de iXGuard en el scheme ${scheme}`);
  } finally {
    rmSync(rb, { force: true });
    rmSync(request, { force: true });
  }

  core.setOutput('toolchains', toolchain);
  core.exportVariable('TOOLCHAINS', toolchain);
  core.info(`TOOLCHAINS=${toolchain}`);
}

run(main);
