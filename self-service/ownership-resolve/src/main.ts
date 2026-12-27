import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { unidadTeams } from '@platform-actions/lib/teams';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { pattern: RX.repoName });
  const requireTeams = bool('require-teams');
  let unidad = core.getInput('unidad');
  let equipo = core.getInput('equipo');
  const gh = client(str('token', { required: true }));

  if (repo) {
    if (unidad || equipo) fail('Usar repository o unidad/equipo, no ambos');
    if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`No existe el repositorio ${org}/${repo}`);
    const own = await repoOwnership(gh, org, repo);
    if (own.source === 'none')
      fail(
        `${repo} no declara unidad/equipo válidos (custom properties o topics unidad-*/equipo-*). Si se creó fuera del self-service, el equipo de plataforma lo regulariza con platform-selfservice → github-repo-adopt`,
      );
    if (own.source === 'topics') core.warning(`${repo} sin custom properties unidad/equipo; se usan los topics`);
    ({ unidad, equipo } = own);
  } else {
    if (!RX.kebab.test(unidad)) fail('unidad inválida (kebab-case, 3-30 caracteres)');
    if (equipo && !RX.kebab.test(equipo)) fail('equipo inválido (kebab-case, 3-30 caracteres)');
  }

  const teams = unidadTeams(unidad);
  if (requireTeams) {
    const missing = [];
    for (const slug of Object.values(teams))
      if (!(await orNull(gh.rest.teams.getByName({ org, team_slug: slug })))) missing.push(slug);
    if (missing.length)
      fail(`No existe ${missing.join(', ')}: créalos con platform-selfservice → github-team-create (DevSecOps)`);
  }
  core.setOutput('unidad', unidad);
  core.setOutput('equipo', equipo);
  core.setOutput('dev-team', teams.dev);
  core.setOutput('lt-team', teams.lt);
  core.setOutput('qa-team', teams.qa);
  core.info(`Propiedad: unidad=${unidad} equipo=${equipo || '—'} (equipos ${Object.values(teams).join(', ')})`);
}

run(main);
