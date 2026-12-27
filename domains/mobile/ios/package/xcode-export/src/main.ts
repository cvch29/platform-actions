import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { requireMacOS } from '@platform-actions/lib/apple';
import { bool, str } from '@platform-actions/lib/inputs';

function sha256(path: string): Promise<string> {
  return new Promise((ok, ko) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', ko)
      .on('end', () => ok(h.digest('hex')));
  });
}

async function main(): Promise<void> {
  requireMacOS('xcode-export');
  const archive = resolve(str('archive-path', { required: true }));
  const plist = resolve(str('export-options-plist', { required: true }));
  const out = resolve(str('export-path') || join(dirname(archive), 'export'));
  const allowUpdates = bool('allow-provisioning-updates');
  if (!existsSync(join(archive, 'Info.plist'))) fail(`No es un .xcarchive válido: ${archive}`);
  if (!existsSync(plist)) fail(`No existe el ExportOptions.plist: ${plist}`);
  if ((await exec('plutil', ['-lint', plist], { ignoreReturnCode: true })) !== 0)
    fail(`${plist} no es un plist válido`);

  const args = [
    '-exportArchive',
    '-archivePath',
    archive,
    '-exportOptionsPlist',
    plist,
    '-exportPath',
    out,
    ...(allowUpdates ? ['-allowProvisioningUpdates'] : []),
  ];
  const code = await exec('xcodebuild', args, { ignoreReturnCode: true });
  if (code !== 0) fail(`xcodebuild -exportArchive falló (código ${code})`);

  const ipas = existsSync(out) ? readdirSync(out).filter((f) => f.endsWith('.ipa')) : [];
  const [name] = ipas;
  if (!name || ipas.length !== 1) fail(`Se esperaba una IPA en ${out} y hay ${ipas.length}`);
  const ipa = join(out, name);
  const digest = await sha256(ipa);

  core.setOutput('ipa-path', ipa);
  core.setOutput('ipa-sha256', digest);
  core.setOutput('export-path', out);
  await core.summary
    .addHeading('IPA exportada', 3)
    .addTable([
      ['IPA', ipa],
      ['sha256', digest],
    ])
    .write();
}

run(main);
