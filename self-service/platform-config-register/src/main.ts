import * as core from '@actions/core';

import { run } from '@platform-actions/lib/action';
import { client } from '@platform-actions/lib/github';
import { footer, openPr, read, type GitopsRepo } from '@platform-actions/lib/gitops';
import { RX, str } from '@platform-actions/lib/inputs';
import { domainOf } from '@platform-actions/lib/ownership';
import { findPr } from '@platform-actions/lib/pulls';

import { applies, configFiles, DOMINIOS } from './files.js';

async function main(): Promise<void> {
  const token = str('token', { required: true });
  const org = str('organization', { required: true, pattern: RX.org });
  const repository = str('repository', { required: true, pattern: RX.repoName, message: 'repository inválido' });
  const dominio = str('dominio') || domainOf(repository);
  const base = str('config-ref', { required: true, pattern: RX.branch, message: 'config-ref inválido' });
  core.setOutput('url', '');
  core.setOutput('files', '');

  if (!applies(dominio)) {
    core.notice(`${dominio} no carga configuración de plataforma (solo ${DOMINIOS.join(', ')}): no se crea nada`);
    return;
  }

  const r: GitopsRepo = { gh: client(token), owner: org, repo: 'platform-workflows', base };
  const branch = `selfservice/platform-config-${repository}`;
  const open = await findPr(r.gh, r.owner, r.repo, base, branch);
  if (open) {
    core.notice(`Ya hay un PR abierto con la configuración de ${repository}: ${open}`);
    core.setOutput('url', open);
    return;
  }

  const additions: Record<string, string> = {};
  for (const [path, content] of Object.entries(configFiles(repository))) {
    if ((await read(r, path)) !== null) core.info(`${path} ya existe: se mantiene`);
    else additions[path] = content;
  }
  const files = Object.keys(additions);
  if (!files.length) {
    core.notice(`${repository} ya tiene su configuración en platform-workflows`);
    return;
  }

  await openPr(
    r,
    branch,
    `feat(config): configuración de plataforma de ${repository}`,
    `Archivos de \`${repository}\` (dominio \`${dominio}\`), vacíos para que el equipo los complete:\n\n` +
      files.map((f) => `- \`${f}\``).join('\n') +
      '\n\nSe suman a las capas `<tipo>.yml` y `<tipo>-<vertical>-<technology>.yml`; si un env se repite, gana este archivo.' +
      footer(core.getInput('requester')),
    additions,
  );
  core.setOutput('files', files.join('\n'));
}

run(main);
