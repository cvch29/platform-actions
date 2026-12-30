import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { verticalTeams } from '@platform-actions/lib/teams';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { pattern: RX.repoName });
  const requireTeams = bool('require-teams');
  let vertical = core.getInput('vertical');
  const squad = core.getInput('squad');
  const team = core.getInput('team');
  let grupo = squad || team;
  let grupoTipo = squad ? 'squad' : team ? 'team' : '';
  const gh = client(str('token', { required: true }));

  if (repo) {
    if (vertical || grupo) fail('Usar repository o vertical/squad/team, no ambos');
    if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`No existe el repositorio ${org}/${repo}`);
    const own = await repoOwnership(gh, org, repo);
    if (own.error)
      fail(
        `${repo}: ${own.error}. Si se creó fuera del self-service, el equipo de plataforma lo regulariza con platform-selfservice → github-repo-adopt`,
      );
    ({ vertical, grupo, grupoTipo } = own);
  } else {
    if (!RX.kebab.test(vertical)) fail('vertical inválida (kebab-case, 3-30 caracteres)');
    if (squad && team) fail('squad y team son excluyentes');
    if (grupo && !RX.kebab.test(grupo)) fail(`${grupoTipo} inválido (kebab-case, 3-30 caracteres)`);
  }

  const teams = verticalTeams(vertical);
  if (requireTeams) {
    const missing = [];
    for (const slug of Object.values(teams))
      if (!(await orNull(gh.rest.teams.getByName({ org, team_slug: slug })))) missing.push(slug);
    if (missing.length)
      fail(`No existe ${missing.join(', ')}: créalos con platform-selfservice → github-team-create (DevSecOps)`);
  }
  core.setOutput('vertical', vertical);
  core.setOutput('grupo', grupo);
  core.setOutput('grupo-tipo', grupoTipo);
  core.setOutput('dev-team', teams.dev);
  core.setOutput('lt-team', teams.lt);
  core.setOutput('qa-team', teams.qa);
  core.info(
    `Propiedad: cp_vertical=${vertical} ${grupoTipo ? `cp_${grupoTipo}=${grupo}` : '(sin squad ni team)'} (equipos ${Object.values(teams).join(', ')})`,
  );
}

run(main);
