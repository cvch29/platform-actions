import { randomBytes } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX } from '@platform-actions/lib/apple';
import { str } from '@platform-actions/lib/inputs';

import { parseOptions, RUBY } from './options.js';

async function main(): Promise<void> {
  const project = resolve(str('project', { required: true }));
  const target = str('target', { required: true, pattern: APPLE_RX.name });
  const configuration = str('configuration', { required: true, pattern: APPLE_RX.name });
  if (!project.endsWith('.xcodeproj') || !existsSync(project)) fail(`No existe el proyecto .xcodeproj: ${project}`);

  let options: Record<string, string>;
  try {
    options = parseOptions(core.getInput('options', { required: true }));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }

  const dir = process.env.RUNNER_TEMP ?? tmpdir();
  const id = randomBytes(6).toString('hex');
  const script = join(dir, `xcode-project-settings-${id}.rb`);
  const request = join(dir, `xcode-project-settings-${id}.json`);
  writeFileSync(script, RUBY);
  writeFileSync(request, JSON.stringify({ project, target, configuration, options }), { mode: 0o600 });
  try {
    const code = await exec('ruby', [script, request], { ignoreReturnCode: true });
    if (code === 2) fail('Falta la gem xcodeproj en el runner (gem install xcodeproj o instalar CocoaPods)');
    if (code !== 0) fail(`No se pudieron escribir los build settings de ${target} (${configuration})`);
  } finally {
    rmSync(script, { force: true });
    rmSync(request, { force: true });
  }
  core.info(`${Object.keys(options).length} build settings escritos en ${target} (${configuration})`);
}

run(main);
