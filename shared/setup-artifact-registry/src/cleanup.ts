import { join } from 'node:path';

import { GRADLE_PASSWORD, GRADLE_USER } from './ecosystems/gradle.js';

export const GRADLE_INIT = join('.gradle', 'init.d', 'platform-artifact-registry.gradle');
export const GITHUB_GRADLE_INIT = join('.gradle', 'init.d', 'platform-github-packages.gradle');
export const GITHUB_GRADLE_KEYS = ['platformGithubPackagesUsername', 'platformGithubPackagesToken'];

export const isPlatformMavenSettings = (text: string) =>
  /<id>platform<\/id>/.test(text) || /<id>platform-github<\/id>/.test(text);

export const isPlatformNpmrc = (text: string) =>
  /:_auth=/.test(text) || /:_password=/.test(text) || /\/\/npm\.pkg\.github\.com\/:_authToken=/.test(text);

export function stripPlatformProperties(text: string): string {
  const keys = new Set([GRADLE_USER, GRADLE_PASSWORD, ...GITHUB_GRADLE_KEYS]);
  const kept = text.split(/\r?\n/).filter((l) => l.trim() && !keys.has(l.split('=')[0]!.trim()));
  return kept.length ? kept.join('\n') + '\n' : '';
}
