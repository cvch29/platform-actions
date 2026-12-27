import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX, requireMacOS, xcodeContainer } from '@platform-actions/lib/apple';
import { bool, int, str } from '@platform-actions/lib/inputs';

async function main(): Promise<void> {
  requireMacOS('xcode-archive');
  const scheme = str('scheme', { required: true, pattern: APPLE_RX.name });
  const configuration = str('configuration', { required: true, pattern: APPLE_RX.name });
  const cwd = resolve(str('working-directory') || '.');
  if (!existsSync(cwd)) fail(`No existe working-directory: ${cwd}`);
  const container = xcodeContainer(cwd, str('workspace'), str('project'));
  const archive = resolve(cwd, str('archive-path') || join('build', `${scheme}.xcarchive`));
  if (!archive.endsWith('.xcarchive')) fail('archive-path debe terminar en .xcarchive');
  const destination = str('destination', { required: true, pattern: /^[A-Za-z0-9 =,._/:-]+$/ });
  const toolchain = str('toolchain', { pattern: /^[A-Za-z0-9._-]+$/ });
  const jobs = int('jobs', 0, 64);
  const swiftFlags = core.getInput('other-swift-flags');
  const resolvePackages = bool('resolve-packages');
  const auth = str('package-authorization-provider', { pattern: /^(netrc|keychain)$/ });

  const temp = process.env.RUNNER_TEMP ?? tmpdir();
  const derivedData = join(temp, 'xcode-archive', 'DerivedData');
  const packages = join(temp, 'xcode-archive', 'SourcePackages');
  mkdirSync(dirname(archive), { recursive: true });

  const common = [
    ...container,
    '-scheme',
    scheme,
    '-derivedDataPath',
    derivedData,
    '-clonedSourcePackagesDirPath',
    packages,
    ...(auth ? ['-packageAuthorizationProvider', auth] : []),
  ];

  if (resolvePackages) {
    const code = await exec('xcodebuild', ['-resolvePackageDependencies', ...common], { cwd, ignoreReturnCode: true });
    if (code !== 0) fail('No se pudieron resolver los paquetes SPM');
  }

  const args = [
    'archive',
    ...common,
    '-configuration',
    configuration,
    '-destination',
    destination,
    '-archivePath',
    archive,
    ...(resolvePackages ? ['-disableAutomaticPackageResolution'] : []),
    ...(toolchain ? ['-toolchain', toolchain] : []),
    ...(jobs > 0 ? ['-jobs', String(jobs)] : []),
    ...(swiftFlags ? [`OTHER_SWIFT_FLAGS=${swiftFlags}`] : []),
  ];
  const code = await exec('xcodebuild', args, { cwd, ignoreReturnCode: true });
  if (code !== 0) fail(`xcodebuild archive falló (código ${code})`);
  if (!existsSync(join(archive, 'Info.plist'))) fail(`xcodebuild terminó sin generar un archive válido en ${archive}`);

  core.setOutput('archive-path', archive);
  await core.summary
    .addHeading('Archive iOS', 3)
    .addTable([
      ['Scheme', scheme],
      ['Configuración', configuration],
      ['Toolchain', toolchain || 'Xcode'],
      ['Archive', archive],
    ])
    .write();
}

run(main);
