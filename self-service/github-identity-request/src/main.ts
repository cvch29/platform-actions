import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { footer, gitopsRepo, ok, openPr, read, type GitopsRepo } from '@platform-actions/lib/gitops';
import { choice, list, RX, str } from '@platform-actions/lib/inputs';

import {
  apply,
  entry,
  key,
  NAME,
  parse,
  query,
  serialize,
  stacksOf,
  TRIBU,
  validate,
  type Catalog,
  type Entry,
} from './registro.js';

const ENVS = ['dev', 'qa', 'prod'];

async function json<T>(r: GitopsRepo, path: string): Promise<T> {
  const text = await read(r, path);
  if (text === null) fail(`No existe ${path} en ${r.owner}/${r.repo}`);
  return ok(() => JSON.parse(text) as T);
}

async function checkDominio(r: GitopsRepo, org: string, dominio: string): Promise<void> {
  let schema: { property_name: string; allowed_values?: string[] | null }[];
  try {
    schema = (await r.gh.request('GET /orgs/{org}/properties/schema', { org })).data as typeof schema;
  } catch {
    fail('No se pudo leer el esquema de custom properties (la App necesita organization custom properties: read)');
  }
  const prop = schema.find((p) => p.property_name === 'dominio');
  if (!prop)
    fail(
      'La organización no tiene la custom property dominio: ejecutar workflows-self-service-github-org-custom-properties',
    );
  if (prop.allowed_values && !prop.allowed_values.includes(dominio))
    fail(`${dominio} no es un valor permitido de la custom property dominio (${prop.allowed_values.join(', ')})`);
}

async function repositories(r: GitopsRepo, org: string, e: Entry): Promise<string[]> {
  const items = await r.gh.paginate('GET /orgs/{org}/properties/values', {
    org,
    repository_query: query(e),
    per_page: 100,
  });
  return (items as { repository_name: string }[]).map((i) => i.repository_name).sort();
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const r = gitopsRepo(core.getInput('token'), core.getInput('infra-repository'), core.getInput('infra-ref') || 'main');
  const e: Entry = entry(
    str('tribu', { required: true, pattern: TRIBU, message: 'tribu: minúscula, sin guiones, 2 a 13 caracteres' }),
    str('squad', { required: true, pattern: NAME, message: 'squad: kebab-case, 2 a 40 caracteres' }),
    str('dominio', { required: true, pattern: NAME, message: 'dominio: kebab-case, 2 a 40 caracteres' }),
    str('stack', { pattern: NAME, message: 'stack: kebab-case, 2 a 40 caracteres' }),
  );
  const accion = choice('action', ['alta', 'baja'] as const);
  const envs = list(core.getInput('environments'));
  if (!envs.length || envs.some((x) => !ENVS.includes(x))) fail('environments: dev, qa, prod');

  const catalog: Catalog = {
    tribus: await json(r, 'catalog/tribus.json'),
    dominios: await json(r, 'catalog/dominios.json'),
  };
  const errors = validate(catalog, e);
  if (errors.length) fail(errors.join('\n'));
  if (accion === 'alta') await checkDominio(r, org, e.dominio);

  const repos = await repositories(r, org, e);
  core.setOutput('repositories', repos.join(','));
  if (!repos.length)
    core.warning(
      `Ningún repo tiene hoy ${key(e)}: la identidad no la usará nadie hasta que alguno tenga esas custom properties`,
    );

  const additions: Record<string, string> = {};
  const done: string[] = [];
  for (const env of envs) {
    const path = `environments/${env}/tribus/registro.json`;
    const text = await read(r, path);
    if (text === null) fail(`${env} no tiene el stack tribus (${path})`);
    const res = apply(
      ok(() => parse(text)),
      e,
      accion,
    );
    if (res.error) fail(`${env}: ${res.error}`);
    if (!res.changed) {
      core.notice(`${key(e)} ${accion === 'alta' ? 'ya está' : 'no está'} en ${env}`);
      continue;
    }
    additions[path] = serialize(res.next);
    done.push(env);
  }
  if (!done.length) fail(`Sin cambios: ${key(e)} ${accion === 'alta' ? 'ya está' : 'no está'} en ${envs.join(', ')}`);

  const verb = accion === 'alta' ? 'alta' : 'baja';
  const slug = key(e).split('/').join('-');
  const dominio = catalog.dominios[e.dominio]!;
  const subjects = stacksOf(dominio, e)
    .map(
      (s) =>
        `- \`repository_owner_id:<org>:repo_property_tribu:${e.tribu}:repo_property_squad:${e.squad}:repo_property_dominio:${e.dominio}:repo_property_stack:${s}:environment:<ambiente>\``,
    )
    .join('\n');
  const reposText = repos.length
    ? repos.map((n) => `- \`${n}\``).join('\n')
    : '_Ningún repo tiene hoy esta combinación de custom properties._';
  const next =
    accion === 'alta'
      ? 'Al hacer merge, `infra-<ambiente>` crea la identidad `id-gh-' +
        `${slug}-<ambiente>\`` +
        ' (y el Key Vault de la tribu si es la primera) y publica su client ID en la variable `AZURE_GH_IDENTITIES`. ' +
        'Después, `github-oidc-subject` configura la plantilla del subject en los repos (cambia su login a Azure: hacerlo cuando el repo ya use la identidad nueva).'
      : 'Al hacer merge, `infra-<ambiente>` elimina la identidad y su client ID sale de `AZURE_GH_IDENTITIES`.';
  await openPr(
    r,
    `selfservice/github-identity-${verb}-${slug}`,
    `feat(tribus): ${verb} de identidad ${key(e)} en ${done.join(', ')}`,
    `${verb[0]!.toUpperCase()}${verb.slice(1)} de la identidad de GitHub Actions para \`${key(e)}\` en ${done.join(', ')}.\n\n` +
      `Subjects (uno por stack):\n\n${subjects}\n\n` +
      `Permisos del dominio \`${e.dominio}\`: ${dominio.grants.map((g) => `\`${g}\``).join(', ')}.\n\n` +
      `Repos con esta combinación hoy:\n\n${reposText}\n\n${next}` +
      footer(core.getInput('requester')),
    additions,
  );
}

run(main);
