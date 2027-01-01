import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run, sleep } from '@platform-actions/lib/action';
import { choice, int, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { Arm, armError } from './arm.js';
import { checkPolicy, ENVIRONMENTS, loadBundle, type ApiBundle, type Environment } from './config.js';
import { obsolete, plan, releaseId, revisionsFrom } from './revisions.js';
import { judge, probes } from './smoke.js';

const DEFAULT_POLICY = join(dirname(fileURLToPath(import.meta.url)), '..', 'policy.xml');

async function az(args: string[]): Promise<string> {
  const { stdout } = await getExecOutput('az', args, { silent: true });
  return stdout.trim();
}

function load(dir: string): ApiBundle {
  try {
    return loadBundle(dir);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

function validate(b: ApiBundle): void {
  core.setOutput('api-id', b.config.name);
  core.setOutput('spec-path', relative(process.cwd(), b.specPath));
  core.summary.addHeading(`API ${b.config.displayName}`, 3).addTable([
    [
      { data: 'Dato', header: true },
      { data: 'Valor', header: true },
    ],
    ['Id', b.config.name],
    ['Ruta pública', `/${b.config.path}`],
    ['Productos', b.config.products.join(', ')],
    ['Suscripción', b.config.subscriptionRequired ? 'requerida' : 'no requerida'],
    ['Operaciones', String(b.operations.length)],
    ['Política de la API', b.policy ? 'policy.xml del repo' : 'base de plataforma'],
    ['Políticas por operación', b.operationPolicies.map((p) => p.operation.operationId).join(', ') || '—'],
    ...ENVIRONMENTS.map((e) => [`Backend ${e}`, b.config.backends[e]]),
  ]);
  core.info(`api.yml, contrato (${b.operations.length} operaciones) y políticas válidos`);
}

async function publish(b: ApiBundle, env: Environment, label: string): Promise<void> {
  const rg = str('resource-group', { required: true, pattern: /^[A-Za-z0-9._()-]{1,90}$/ });
  const name = str('apim-name', { required: true, pattern: /^[a-zA-Z][a-zA-Z0-9-]{0,48}[a-zA-Z0-9]$/ });
  const keep = int('keep-revisions', 1, 50);
  const subscription =
    str('subscription-id', { pattern: /^[0-9a-f-]{36}$/ }) ||
    (await az(['account', 'show', '--query', 'id', '-o', 'tsv']));
  if (!/^[0-9a-f-]{36}$/.test(subscription)) fail('No se pudo resolver la suscripción (azure-login previo)');
  const token = await az([
    'account',
    'get-access-token',
    '--resource',
    'https://management.azure.com/',
    '--query',
    'accessToken',
    '-o',
    'tsv',
  ]);
  core.setSecret(token);
  const arm = Arm.service(token, subscription, rg, name);
  const c = b.config;
  const api = `/apis/${c.name}`;

  const service = await arm.get<{ properties?: { gatewayUrl?: string } }>('');
  if (!service) fail(`No existe la instancia de APIM ${name} en ${rg} (la crea plataforma con Terraform)`);
  const products = await arm.list<{ name: string }>('/products');
  const missing = c.products.filter((p) => !products.some((x) => x.name === p));
  if (missing.length)
    fail(`Productos inexistentes en ${name}: ${missing.join(', ')} (los crea plataforma con Terraform)`);

  const exists = (await arm.get(api)) !== null;
  const revisions = exists ? revisionsFrom(await arm.list(`${api}/revisions`)) : [];
  const p = plan(exists, revisions, label);
  const rev = `${api};rev=${p.revision}`;
  core.info(`Plan: ${p.action} (revisión ${p.revision})`);

  if (p.action === 'create-api' || p.action === 'create') {
    const props = {
      displayName: c.displayName,
      description: c.description,
      path: c.path,
      serviceUrl: c.backends[env],
      protocols: ['https'],
      subscriptionRequired: c.subscriptionRequired,
      apiRevisionDescription: label,
    };
    if (p.action === 'create')
      await arm.call('PUT', rev, { properties: { ...props, sourceApiId: `${arm.base}${api}` } }, true);
    await arm.call(
      'PUT',
      p.action === 'create-api' ? api : rev,
      { properties: { ...props, format: b.specFormat, value: b.specText } },
      true,
    );

    const xml = b.policy?.xml ?? checkPolicy(readFileSync(DEFAULT_POLICY, 'utf8'), 'policy.xml de plataforma');
    await arm.call('PUT', `${rev}/policies/policy`, { properties: { format: 'rawxml', value: xml } }, true);

    if (b.operationPolicies.length) {
      const ops = await arm.list<{ name: string; properties?: { method?: string; urlTemplate?: string } }>(
        `${rev}/operations`,
      );
      for (const op of b.operationPolicies) {
        const o = op.operation;
        const found =
          ops.find((x) => x.properties?.method === o.method && x.properties?.urlTemplate === o.path) ??
          ops.find((x) => x.name === o.operationId);
        if (!found)
          fail(`APIM no tiene la operación ${o.method} ${o.path} (${o.operationId}) tras importar el contrato`);
        await arm.call(
          'PUT',
          `${rev}/operations/${found.name}/policies/policy`,
          { properties: { format: 'rawxml', value: op.xml } },
          true,
        );
      }
    }
  }

  for (const product of c.products) await arm.call('PUT', `/products/${product}/apis/${c.name}`);
  const linked = await arm.list<{ name: string }>(`${api}/products`);
  const extra = linked.map((x) => x.name).filter((x) => !c.products.includes(x));
  if (extra.length)
    core.warning(
      `La API también está en productos que api.yml no lista: ${extra.join(', ')} (no se quitan automáticamente)`,
    );

  if (p.action === 'create' || p.action === 'release')
    await arm.call('PUT', `${rev}/releases/${releaseId(p.revision, label)}`, {
      properties: { apiId: `/apis/${c.name};rev=${p.revision}`, notes: `${label} · ${process.env.GITHUB_SHA ?? ''}` },
    });

  const after = revisionsFrom(await arm.list(`${api}/revisions`));
  const removed = obsolete(after, keep);
  for (const r of removed) await arm.call('DELETE', `${api};rev=${r}`, undefined, true);

  const gateway = `${(service.properties?.gatewayUrl ?? '').replace(/\/+$/, '')}/${c.path}`;
  core.setOutput('api-id', c.name);
  core.setOutput('revision', String(p.revision));
  core.setOutput('gateway-url', gateway);
  const result = {
    'create-api': 'API creada',
    create: 'revisión nueva publicada como actual',
    release: 'revisión existente marcada como actual',
    skip: 'ya estaba publicada como actual',
  }[p.action];
  core.summary.addHeading(`APIM ${name} · ${env}`, 3).addTable([
    [
      { data: 'Dato', header: true },
      { data: 'Valor', header: true },
    ],
    ['API', `${c.displayName} (${c.name})`],
    ['Versión', label],
    ['Revisión', `${p.revision} · ${result}`],
    ['URL', gateway],
    ['Backend', c.backends[env]],
    ['Productos', c.products.join(', ')],
    ['Revisiones eliminadas', removed.join(', ') || '—'],
  ]);
}

async function status(url: string): Promise<number> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 599;
  }
}

async function smoke(b: ApiBundle, gateway: string): Promise<void> {
  const list = probes(gateway, b.operations);
  if (!list.length) {
    log.skip('El contrato no tiene operaciones GET sin parámetros de ruta: smoke omitido');
    return;
  }
  const rows: string[][] = [];
  let failed = 0;
  for (const p of list) {
    let v = judge(await status(p.url), b.config.subscriptionRequired);
    for (let attempt = 1; !v.ok && v.retry && attempt < 6; attempt++) {
      await sleep(10_000);
      v = judge(await status(p.url), b.config.subscriptionRequired);
    }
    if (!v.ok) failed++;
    core.info(`${v.ok ? 'OK' : 'FALLA'} GET ${p.url} → ${v.detail}`);
    rows.push([p.operationId, `GET ${p.url}`, `${v.ok ? '✅' : '❌'} ${v.detail}`]);
  }
  core.summary.addHeading('Smoke del gateway (sin credenciales)', 3).addTable([
    [
      { data: 'Operación', header: true },
      { data: 'Llamada', header: true },
      { data: 'Resultado', header: true },
    ],
    ...rows,
  ]);
  if (failed) {
    await core.summary.write();
    fail(`Smoke: ${failed} de ${list.length} operaciones fallaron`);
  }
}

run(async () => {
  const operation = choice('operation', ['validate', 'publish', 'smoke'] as const);
  const dir = str('api-directory', { required: true, pattern: /^[A-Za-z0-9._/-]{1,200}$/ });
  if (dir.split('/').includes('..')) fail('api-directory debe estar dentro del repo');
  const b = load(dir);
  validate(b);
  if (operation === 'publish') {
    const env = choice('environment', ENVIRONMENTS);
    const version = str('version', {
      required: true,
      pattern: /^v\d+\.\d+\.\d+(-(rc|dev)\.\d+)?$/,
      message: 'version debe ser vX.Y.Z, vX.Y.Z-rc.N o vX.Y.Z-dev.N',
    });
    try {
      await publish(b, env, version);
    } catch (e) {
      fail(`APIM: ${armError(e)}`);
    }
  }
  if (operation === 'smoke') {
    const gateway = str('gateway-url', {
      required: true,
      pattern: /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~/-]*)?$/,
      message: 'gateway-url debe ser https://host/ruta',
    });
    await smoke(b, gateway);
  }
  await core.summary.write();
});
