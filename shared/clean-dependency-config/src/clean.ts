import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  GITHUB_GRADLE_INIT,
  GRADLE_INIT,
  isPlatformMavenSettings,
  isPlatformNpmrc,
  repoRule,
  stripPlatformProperties,
  walkRepo,
  type EcosystemId,
} from '@platform-actions/lib/dependency-config';

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

export function cleanHome(home: string): string[] {
  const cleaned: string[] = [];
  const settings = join(home, '.m2', 'settings.xml');
  const npmrc = join(home, '.npmrc');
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
  if (isPlatformNpmrc(read(npmrc))) {
    rmSync(npmrc, { force: true });
    cleaned.push('~/.npmrc');
  }
  return cleaned;
}

export interface RepoChange {
  file: string;
  what: string;
}

export function cleanRepo(wd: string, ecosystems: readonly EcosystemId[]): RepoChange[] {
  const rows: RepoChange[] = [];
  for (const file of walkRepo(wd)) {
    const rule = repoRule(ecosystems, file);
    if (!rule) continue;
    const path = join(wd, file);
    let what: string;
    if ('remove' in rule) {
      rmSync(path, { force: true });
      what = rule.remove;
    } else {
      const r = rule.clean(readFileSync(path, 'utf8'));
      if (!r.removed.length) continue;
      writeFileSync(path, r.text);
      what = `se quitó ${r.removed.join(', ')}`;
    }
    rows.push({ file, what });
  }
  return rows;
}
