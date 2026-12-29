import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { list } from '@platform-actions/lib/inputs';

import {
  detect,
  ECOSYSTEM_IDS,
  GITHUB_NPM_REGISTRY,
  githubGradleInit,
  githubMavenUrl,
  GRADLE_GH_TOKEN,
  GRADLE_GH_USER,
  mergeMavenSettings,
  mergeNpmrc,
  mergeProperties,
  type EcosystemId,
  type GithubPackages,
} from './github.js';

const GRADLE_INIT = join('.gradle', 'init.d', 'platform-github-packages.gradle');

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o600 });
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

async function main(): Promise<void> {
  core.setOutput('configured', 'false');
  core.setOutput('ecosystems', '');
  core.setOutput('maven-url', '');
  const token = core.getInput('token');
  if (!token) {
    core.notice('Sin token (GH_PACKAGES_TOKEN): GitHub Packages no se configura');
    return;
  }
  core.setSecret(token);
  const owner = (process.env.GITHUB_REPOSITORY_OWNER ?? '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(owner)) fail('GITHUB_REPOSITORY_OWNER inválido');
  const gh: GithubPackages = { owner, username: process.env.GITHUB_ACTOR || 'x-access-token', token };

  const wd = resolve(process.env.GITHUB_WORKSPACE ?? process.cwd(), core.getInput('working-directory') || '.');
  const wanted = core.getInput('technology') || 'auto';
  let active: EcosystemId[];
  if (wanted === 'auto') active = detect((f) => existsSync(join(wd, f)));
  else {
    const ids = list(wanted);
    for (const id of ids)
      if (!(ECOSYSTEM_IDS as readonly string[]).includes(id))
        fail(`technology: ${id} no soportado (${ECOSYSTEM_IDS.join(' ')} | auto)`);
    active = ECOSYSTEM_IDS.filter((e) => ids.includes(e));
  }
  if (!active.length) {
    core.info(`Sin Maven, Gradle ni npm en ${wd}: GitHub Packages no se configura`);
    return;
  }

  const home = homedir();
  const rows: string[][] = [];
  for (const eco of active) {
    if (eco === 'maven') {
      const path = join(home, '.m2', 'settings.xml');
      const r = mergeMavenSettings(read(path), gh);
      write(path, r.text);
      rows.push([
        'maven',
        githubMavenUrl(owner),
        r.merged ? '~/.m2/settings.xml · perfil platform, mirror *,!github' : '~/.m2/settings.xml · Central + GitHub',
      ]);
    } else if (eco === 'gradle') {
      write(join(home, GRADLE_INIT), githubGradleInit(owner));
      const props = join(home, '.gradle', 'gradle.properties');
      write(props, mergeProperties(read(props), { [GRADLE_GH_USER]: gh.username, [GRADLE_GH_TOKEN]: token }));
      rows.push(['gradle', githubMavenUrl(owner), `githubPackages (~/${GRADLE_INIT})`]);
    } else {
      const path = join(home, '.npmrc');
      write(path, mergeNpmrc(read(path), gh));
      rows.push(['npm', GITHUB_NPM_REGISTRY, `@${owner} (~/.npmrc)`]);
    }
  }

  core.setOutput('configured', 'true');
  core.setOutput('ecosystems', active.join(' '));
  core.setOutput('maven-url', githubMavenUrl(owner));
  await core.summary
    .addHeading(`GitHub Packages · ${owner}`, 3)
    .addTable([
      [
        { data: 'Ecosistema', header: true },
        { data: 'URL', header: true },
        { data: 'Configuración', header: true },
      ],
      ...rows,
    ])
    .write();
}

run(main);
