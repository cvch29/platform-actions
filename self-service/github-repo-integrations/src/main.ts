import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, orNull } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';

import { parseChanges } from './allowed.js';

async function main(): Promise<void> {
  const owner = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  if (repo.startsWith('platform-')) fail('Los repos platform-* los gestiona DevSecOps');
  let changes: Map<string, string>;
  try {
    changes = parseChanges(core.getInput('variables'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const gh = client(str('token', { required: true }));
  const rows: string[][] = [];
  for (const [name, value] of changes) {
    const cur = await orNull(gh.rest.actions.getRepoVariable({ owner, repo, name }));
    if (!value) {
      if (cur) await gh.rest.actions.deleteRepoVariable({ owner, repo, name });
      rows.push([name, cur?.value ?? '—', cur ? 'eliminada' : 'no existía']);
    } else if (cur?.value === value) rows.push([name, value, 'sin cambios']);
    else {
      if (cur) await gh.rest.actions.updateRepoVariable({ owner, repo, name, value });
      else await gh.rest.actions.createRepoVariable({ owner, repo, name, value });
      rows.push([name, value, cur ? `antes: ${cur.value}` : 'creada']);
    }
  }
  await core.summary
    .addHeading(`Integraciones de ${repo}`, 3)
    .addTable([['Variable', 'Valor', 'Resultado'].map((data) => ({ data, header: true })), ...rows])
    .write();
}

run(main);
