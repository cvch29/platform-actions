import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import {
  detectEcosystems,
  ECOSYSTEM_IDS,
  GITHUB_MAVEN_IDS_ENV,
  pomGithubRepoIds,
  walkRepo,
  type EcosystemId,
} from '@platform-actions/lib/dependency-config';
import { bool, list } from '@platform-actions/lib/inputs';

import { cleanHome, cleanRepo } from './clean.js';

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function main(): Promise<void> {
  core.setOutput('ecosystems', '');
  core.setOutput('cleaned', '0');

  const home = cleanHome(homedir());
  if (home.length) core.info(`Configuración anterior de la plataforma eliminada: ${home.join(', ')}`);

  const wd = resolve(process.env.GITHUB_WORKSPACE ?? process.cwd(), core.getInput('working-directory') || '.');
  const wanted = core.getInput('technology') || 'auto';
  let ecosystems: EcosystemId[];
  if (wanted === 'auto')
    ecosystems = detectEcosystems({
      has: (f) => existsSync(join(wd, f)),
      list: (d) => (existsSync(join(wd, d)) ? readdirSync(join(wd, d)) : []),
    });
  else {
    const ids = list(wanted);
    for (const id of ids)
      if (!(ECOSYSTEM_IDS as readonly string[]).includes(id))
        fail(`technology: ${id} no soportado (${ECOSYSTEM_IDS.join(' ')} | auto)`);
    ecosystems = ECOSYSTEM_IDS.filter((id) => ids.includes(id));
  }
  core.setOutput('ecosystems', ecosystems.join(' '));
  if (!ecosystems.length) {
    core.info(`Sin ecosistemas en ${wd}: no hay archivos del repo que limpiar`);
    return;
  }
  if (!bool('repo-files')) {
    core.info('repo-files false: no se tocan los archivos del repo');
    return;
  }

  if (ecosystems.includes('maven')) {
    const ids = [
      ...new Set(
        walkRepo(wd)
          .filter((f) => f === 'pom.xml' || f.endsWith('/pom.xml'))
          .flatMap((f) => pomGithubRepoIds(readFileSync(join(wd, f), 'utf8'))),
      ),
    ];
    if (ids.length) {
      core.exportVariable(GITHUB_MAVEN_IDS_ENV, ids.join(','));
      core.info(
        `Repositorios de GitHub Packages del pom (setup-github-packages los redirige al comodín): ${ids.join(', ')}`,
      );
    }
  }
  const rows = cleanRepo(wd, ecosystems);
  const workspace = process.env.GITHUB_WORKSPACE ?? wd;
  for (const { file, what } of rows)
    core.warning(`${what}: lo configura la plataforma (setup-artifact-registry). Quítalo del repositorio.`, {
      file: relative(workspace, join(wd, file)).split('\\').join('/'),
    });
  core.setOutput('cleaned', String(rows.length));
  core.info(
    rows.length
      ? `Archivos del repo limpiados: ${rows.length}`
      : `Sin repositorios ni registries propios en el repo (${ecosystems.join(' ')})`,
  );
  if (rows.length)
    await core.summary
      .addHeading('Configuración de repositorios eliminada del repo', 4)
      .addTable([
        [
          { data: 'Archivo', header: true },
          { data: 'Cambio', header: true },
        ],
        ...rows.map(({ file, what }) => [html(file), html(what)]),
      ])
      .write();
}

run(main);
