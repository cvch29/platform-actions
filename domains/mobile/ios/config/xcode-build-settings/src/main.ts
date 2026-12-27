import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX, requireMacOS, xcodeContainer } from '@platform-actions/lib/apple';
import { str } from '@platform-actions/lib/inputs';

import { parseShowBuildSettings, selectTarget } from './settings.js';

async function main(): Promise<void> {
  requireMacOS('xcode-build-settings');
  const scheme = str('scheme', { required: true, pattern: APPLE_RX.name });
  const configuration = str('configuration', { required: true, pattern: APPLE_RX.name });
  const cwd = resolve(str('working-directory') || '.');
  const target = str('target', { pattern: APPLE_RX.name });
  const auth = str('package-authorization-provider', { pattern: /^(netrc|keychain)$/ });
  if (!existsSync(cwd)) fail(`No existe working-directory: ${cwd}`);

  const [kind, path] = xcodeContainer(cwd, str('workspace'), str('project'));

  const args = [
    '-showBuildSettings',
    kind,
    path,
    '-scheme',
    scheme,
    '-configuration',
    configuration,
    '-json',
    ...(auth ? ['-packageAuthorizationProvider', auth] : []),
  ];
  const r = await getExecOutput('xcodebuild', args, { cwd, silent: true, ignoreReturnCode: true });
  if (r.exitCode !== 0) fail(`xcodebuild -showBuildSettings falló:\n${r.stderr.trim().slice(-2000)}`);

  let s: Record<string, string>;
  try {
    s = selectTarget(parseShowBuildSettings(r.stdout), target).buildSettings;
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }

  const out: Record<string, string> = {
    'marketing-version': s.MARKETING_VERSION ?? '',
    'current-project-version': s.CURRENT_PROJECT_VERSION ?? '',
    'product-bundle-identifier': s.PRODUCT_BUNDLE_IDENTIFIER ?? '',
    'product-name': s.PRODUCT_NAME ?? '',
    'project-name': s.PROJECT_NAME ?? '',
    'target-name': s.TARGET_NAME ?? '',
    'development-team': s.DEVELOPMENT_TEAM ?? '',
    'project-file-path': s.PROJECT_FILE_PATH ?? '',
    'workspace-path': kind === '-workspace' ? resolve(cwd, path) : '',
  };
  for (const [k, v] of Object.entries(out)) {
    core.setOutput(k, v);
    core.info(`${k.padEnd(26)} ${v}`);
  }
}

run(main);
