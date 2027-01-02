import { existsSync, readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { run } from '@platform-actions/lib/action';
import { dirs, footer, gitopsRepo, openPr } from '@platform-actions/lib/gitops';
import { RX, str } from '@platform-actions/lib/inputs';
import { findPr } from '@platform-actions/lib/pulls';

import { renderVars, repoVars } from './files.js';

async function main(): Promise<void> {
  const token = str('token', { required: true });
  const repository = str('repository', { required: true, pattern: RX.repoName, message: 'repository inválido' });
  const template = str('template');
  core.setOutput('url', '');

  if (!template || !existsSync(template)) {
    core.info(`Sin plantilla de variables${template ? ` (${template} no existe)` : ''}: no se crea nada`);
    return;
  }
  const { vars, pending } = repoVars(readFileSync(template, 'utf8'), template);
  if (!Object.keys(vars).length) {
    core.info(`${template} está vacía: no se crea nada`);
    return;
  }

  const r = gitopsRepo(token, str('vars-repository', { required: true }), str('vars-ref', { required: true }));
  const branch = `selfservice/vars-${repository}`;
  const open = await findPr(r.gh, r.owner, r.repo, r.base, branch);
  if (open) {
    core.notice(`Ya hay un PR abierto con las variables de ${repository}: ${open}`);
    core.setOutput('url', open);
    return;
  }
  if ((await dirs(r, 'vars')).includes(repository)) {
    core.notice(`${repository} ya tiene su carpeta vars/${repository}/: se mantiene`);
    return;
  }

  const path = `vars/${repository}/repo.yml`;
  await openPr(
    r,
    branch,
    `feat(vars): variables de ${repository}`,
    `Variables iniciales de \`${repository}\` desde el golden path (\`${path}\`).\n\n` +
      (pending.length
        ? 'Reemplaza los valores de ejemplo antes del merge; el pipeline falla mientras sigan así:\n\n' +
          pending.map((k) => `- \`${k}\`: \`${vars[k]}\``).join('\n') +
          '\n\n'
        : '') +
      'Después del merge, ejecuta `github-repo-vars` con `mode: apply` y `repository` = este repo.' +
      footer(core.getInput('requester')),
    { [path]: renderVars(vars) },
  );
}

run(main);
