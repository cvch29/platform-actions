import { existsSync, rmSync } from 'node:fs';
import { resolve, sep } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { requireMacOS } from '@platform-actions/lib/apple';
import { bool, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

function insideJobDirs(path: string): boolean {
  return [process.env.GITHUB_WORKSPACE, process.env.RUNNER_TEMP]
    .filter((d): d is string => !!d)
    .map((d) => resolve(d))
    .some((d) => path.startsWith(d + sep));
}

async function setup(): Promise<void> {
  requireMacOS('ixguard-obfuscate');
  const tool = str('ixguard-tool', { required: true });
  const config = resolve(str('config', { required: true }));
  const archive = resolve(str('archive-path', { required: true }));
  const output = resolve(str('output-archive') || archive.replace(/\.xcarchive$/, '-protected.xcarchive'));
  const cleanup = bool('cleanup');
  if (!archive.endsWith('.xcarchive') || !output.endsWith('.xcarchive'))
    fail('Los archives deben terminar en .xcarchive');
  if (output === archive) fail('output-archive debe ser distinto de archive-path');
  if (!existsSync(config)) fail(`No existe la configuración de iXGuard: ${config}`);
  if (!existsSync(resolve(archive, 'Info.plist'))) fail(`No es un .xcarchive válido: ${archive}`);
  if (cleanup) core.saveState('cleanup', JSON.stringify([archive, output]));

  rmSync(output, { recursive: true, force: true });
  const code = await exec(tool, [`-config=${config}`, `-o=${output}`, archive], { ignoreReturnCode: true });
  if (code !== 0) fail(`iXGuard falló (código ${code})`);
  if (!existsSync(resolve(output, 'Info.plist'))) fail(`iXGuard no generó un archive válido en ${output}`);

  core.setOutput('protected-archive-path', output);
  core.info(`Archive protegido: ${output}`);
}

async function post(): Promise<void> {
  const paths: string[] = JSON.parse(core.getState('cleanup') || '[]');
  for (const p of paths) {
    if (!insideJobDirs(p)) {
      log.warn(`No se borra ${p}: está fuera del workspace y de RUNNER_TEMP`);
      continue;
    }
    rmSync(p, { recursive: true, force: true });
    core.info(`Eliminado: ${p}`);
  }
}

if (core.getState('is-post') === 'true') {
  run(post);
} else {
  core.saveState('is-post', 'true');
  run(setup);
}
