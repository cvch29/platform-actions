import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX, loadP8 } from '@platform-actions/lib/apple';
import { bool, str } from '@platform-actions/lib/inputs';

import { ASC_URL, ascJwt, maxBuild, nextPath } from './asc.js';

async function get<T>(path: string, jwt: string): Promise<T> {
  const r = await fetch(`${ASC_URL}${path}`, {
    headers: { Authorization: `Bearer ${jwt}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok)
    fail(`App Store Connect respondió HTTP ${r.status} en ${path.split('?')[0]}: ${(await r.text()).slice(0, 500)}`);
  return (await r.json()) as T;
}

type Builds = { data?: Array<{ attributes?: { version?: string } }>; links?: { next?: string | null } };

async function main(): Promise<void> {
  const buildNumber = str('build-number', { required: true, pattern: APPLE_RX.bundleVersion });
  const appVersion = str('app-version', { required: true, pattern: APPLE_RX.shortVersion });
  const appId = str('apple-app-id', { required: true, pattern: APPLE_RX.appId });
  const keyId = str('api-key-id', { required: true, pattern: APPLE_RX.keyId });
  const issuerId = str('api-issuer-id', { required: true, pattern: APPLE_RX.issuerId });
  const raw = core.getInput('api-key-p8-base64', { required: true });
  const failOnExists = bool('fail-on-exists');
  core.setSecret(raw);

  let pem: string;
  try {
    pem = loadP8(raw);
  } catch (e) {
    fail(`api-key-p8-base64: ${e instanceof Error ? e.message : String(e)}`);
  }
  const jwt = ascJwt(keyId, issuerId, pem);
  core.setSecret(jwt);

  const app = await get<{ data?: { attributes?: { bundleId?: string } } }>(`/apps/${appId}?fields[apps]=bundleId`, jwt);
  const bundleId = app.data?.attributes?.bundleId ?? '';

  const params = new URLSearchParams({
    'filter[app]': appId,
    'filter[preReleaseVersion.version]': appVersion,
    'filter[preReleaseVersion.platform]': 'IOS',
    limit: '200',
    'fields[builds]': 'version',
  });
  const versions: string[] = [];
  const seen = new Set<string>();
  let path: string | null = `/builds?${params}`;
  while (path) {
    if (seen.has(path)) fail('App Store Connect devolvió un enlace de paginación repetido');
    if (seen.size >= 50) fail('Demasiadas páginas de builds (más de 50)');
    seen.add(path);
    const page: Builds = await get<Builds>(path, jwt);
    if (!Array.isArray(page.data)) fail('Respuesta de builds inválida de App Store Connect');
    for (const b of page.data) if (b.attributes?.version) versions.push(b.attributes.version);
    try {
      path = nextPath(page.links?.next);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }

  const exists = versions.includes(buildNumber);
  const last = maxBuild(versions);
  core.setOutput('bundle-id', bundleId);
  core.setOutput('build-number-exists', String(exists));
  core.setOutput('last-build-number', last);
  await core.summary
    .addHeading('TestFlight', 3)
    .addTable([
      ['Bundle ID', bundleId],
      ['Versión', appVersion],
      ['Build a subir', buildNumber],
      ['Build más alto existente', last || 'ninguno'],
      ['Ya existe', exists ? 'sí' : 'no'],
    ])
    .write();

  if (exists) {
    const msg = `El build ${buildNumber} ya existe en App Store Connect para la versión ${appVersion} (más alto: ${last})`;
    if (failOnExists) fail(msg);
    core.warning(msg);
  }
}

run(main);
