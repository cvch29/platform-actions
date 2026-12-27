import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, message, orNull, status } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';

import { CLAIM_KEYS, compliant, describe, desired, type Template } from './subject.js';

const NAME = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;

async function permitted<T>(repo: string, p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (status(e) === 403)
      fail(
        `${repo}: la GitHub App necesita el permiso Actions (read para ver la plantilla, write para cambiarla) en el repo`,
      );
    const text = message(e);
    if (/not opted-in for OIDC/i.test(text))
      fail(
        `${repo}: ${text.split(' - ')[0]}. Habilitar esas custom properties para el token OIDC en la organización (Settings → Actions → OIDC, o POST /orgs/{org}/actions/oidc/customization/properties/repo) y volver a ejecutar`,
      );
    throw e;
  }
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const unidad = str('unidad', { required: true, pattern: NAME });
  const equipo = str('equipo', { required: true, pattern: NAME });
  const dominio = str('dominio', { required: true, pattern: NAME });
  const stack = str('stack', { pattern: NAME });
  const dry = bool('dry-run');
  const listOnly = bool('list-only');
  const gh = client(str('token', { required: true }));

  const items = (await gh.paginate('GET /orgs/{org}/properties/values', {
    org,
    repository_query: [
      `props.unidad:${unidad}`,
      `props.equipo:${equipo}`,
      `props.dominio:${dominio}`,
      stack && `props.stack:${stack}`,
    ]
      .filter(Boolean)
      .join(' '),
    per_page: 100,
  })) as { repository_name: string }[];
  const repos = items.map((i) => i.repository_name).sort();
  if (!repos.length)
    fail(`Ningún repo tiene unidad=${unidad}, equipo=${equipo}, dominio=${dominio}${stack ? `, stack=${stack}` : ''}`);
  core.setOutput('repositories', repos.join(','));
  if (listOnly) return core.info(`Repos: ${repos.join(', ')}`);

  const rows: string[][] = [];
  const changed: string[] = [];
  for (const repo of repos) {
    const current = (await permitted(
      repo,
      orNull(gh.request('GET /repos/{owner}/{repo}/actions/oidc/customization/sub', { owner: org, repo })),
    )) as Template | null;
    if (compliant(current)) {
      rows.push([repo, describe(current), 'sin cambios']);
      continue;
    }
    changed.push(repo);
    if (!dry)
      await permitted(
        repo,
        gh.request('PUT /repos/{owner}/{repo}/actions/oidc/customization/sub', {
          owner: org,
          repo,
          use_default: false,
          include_claim_keys: [...CLAIM_KEYS],
        }),
      );
    rows.push([repo, describe(current), dry ? 'se configuraría' : 'configurado']);
  }

  await core.summary
    .addHeading(
      `Subject OIDC · ${[unidad, equipo, dominio, stack].filter(Boolean).join('/')}${dry ? ' (dry-run)' : ''}`,
      3,
    )
    .addRaw(`Plantilla: <code>${desired().include_claim_keys!.join(', ')}</code>`, true)
    .addTable([['Repo', 'Plantilla actual', 'Acción'].map((data) => ({ data, header: true })), ...rows])
    .write();
  core.setOutput('changed', changed.join(','));
  if (!changed.length) return core.info('Todos los repos ya tienen la plantilla');
  core.notice(`${dry ? 'dry-run: se configurarían' : 'Configurados'}: ${changed.join(', ')}`);
}

run(main);
