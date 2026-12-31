import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, message, splitRepo } from '@platform-actions/lib/github';
import { list, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { DEFAULT_EXPECTED, domainOf, normalize, ownerGroup, rows } from './properties.js';

async function main(): Promise<void> {
  const gh = client(str('github-token', { required: true }));
  const full = workflowRepo();
  const { owner, repo } = splitRepo(full);

  let values: { property_name: string; value: unknown }[];
  try {
    values = (await gh.request('GET /repos/{owner}/{repo}/properties/values', { owner, repo })).data as typeof values;
  } catch (e) {
    return fail(`No se pudieron leer las custom properties de ${full}: ${message(e)}`);
  }
  const props = normalize(values);
  const group = ownerGroup(props);
  if (group.error) core.warning(`${full}: ${group.error}`);
  const dominio = domainOf(repo);

  core.setOutput('properties', JSON.stringify(props));
  core.setOutput('vertical', props.cp_vertical ?? '');
  core.setOutput('squad', props.cp_squad ?? '');
  core.setOutput('team', props.cp_team ?? '');
  core.setOutput('grupo', group.value);
  core.setOutput('grupo-tipo', group.kind);
  core.setOutput('technology', props.cp_technology ?? '');
  core.setOutput('stack', props.cp_technology ?? '');
  core.setOutput('dominio', dominio);
  log.ok(
    `Custom properties de ${full}: dominio ${dominio || '—'} · cp_technology ${props.cp_technology ?? '—'} · cp_vertical ${props.cp_vertical ?? '—'} · ${group.kind || 'grupo'} ${group.value || '—'}`,
  );
  if (core.getInput('summary') === 'false') return;
  const expected = list(core.getInput('expected'));

  await core.summary
    .addHeading(`Custom properties · ${full}`, 3)
    .addTable([
      ['Grupo', 'Propiedad', 'Valor'].map((data) => ({ data, header: true })),
      ...rows(props, expected.length ? expected : DEFAULT_EXPECTED),
    ])
    .write();
}

run(main);
