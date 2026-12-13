import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { pattern: RX.repoName });
  const requireTeams = bool('require-teams');
  let tribu = core.getInput('tribu');
  let squad = core.getInput('squad');
  const gh = client(str('token', { required: true }));

  if (repo) {
    if (tribu || squad) fail('Usar repository o tribu/squad, no ambos');
    if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`No existe el repositorio ${org}/${repo}`);
    const own = await repoOwnership(gh, org, repo);
    if (own.source === 'none')
      fail(
        `${repo} no declara tribu/squad válidos (custom properties o topics tribu-*/squad-*). Si se creó fuera del self-service, el equipo de plataforma lo regulariza con platform-selfservice → github-repo-adopt`,
      );
    if (own.source === 'topics') core.warning(`${repo} sin custom properties tribu/squad; se usan los topics`);
    ({ tribu, squad } = own);
  } else {
    if (!RX.kebab.test(tribu)) fail('tribu inválida (kebab-case, 3-30 caracteres)');
    if (squad && !RX.kebab.test(squad)) fail('squad inválido (kebab-case, 3-30 caracteres)');
  }

  const tribuTeam = `tribu-${tribu}`;
  const squadTeam = squad ? `squad-${tribu}-${squad}` : '';
  if (requireTeams) {
    const t = await orNull(gh.rest.teams.getByName({ org, team_slug: tribuTeam }));
    if (!t) fail(`No existe el equipo ${tribuTeam} (crear la tribu primero)`);
    if (squadTeam) {
      const s = await orNull(gh.rest.teams.getByName({ org, team_slug: squadTeam }));
      if (!s) fail(`No existe el equipo ${squadTeam} (crear el squad primero)`);
      if (s.parent?.id !== t.id) fail(`${squadTeam} no pertenece a ${tribuTeam}`);
    }
  }
  core.setOutput('tribu', tribu);
  core.setOutput('squad', squad);
  core.setOutput('tribu-team', tribuTeam);
  core.setOutput('squad-team', squadTeam);
  core.info(`Propiedad: tribu=${tribu} squad=${squad || '—'} (equipos ${tribuTeam} ${squadTeam})`);
}

run(main);
