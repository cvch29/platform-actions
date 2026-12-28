import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, message, splitRepo } from '@platform-actions/lib/github';
import { str } from '@platform-actions/lib/inputs';

import { KNOWN, normalize, rows } from './properties.js';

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

  core.setOutput('properties', JSON.stringify(props));
  for (const k of KNOWN) core.setOutput(k, props[k] ?? '');
  if (core.getInput('summary') === 'false') return;

  await core.summary
    .addHeading(`Custom properties · ${full}`, 3)
    .addTable([['Grupo', 'Propiedad', 'Valor'].map((data) => ({ data, header: true })), ...rows(props)])
    .write();
}

run(main);
