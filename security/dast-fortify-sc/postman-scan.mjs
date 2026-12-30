import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const BASE = (env.SCDAST_URL || '').replace(/\/+$/, '');
const TOKEN = env.SSC_TOKEN || '';
const START_URL = env.TARGET || '';
const POLL_MS = 30_000;

const fail = (msg) => {
  console.log(`::error::${msg}`);
  process.exit(1);
};

function timeoutMs(t) {
  const m = /^(\d{1,4})([smh])$/.exec(t || '');
  if (!m) fail(`timeout inválido: ${t}`);
  return Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000 }[m[2]];
}

async function api(method, path, { json, body, query, contentType } = {}) {
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
  const headers = { Authorization: `FORTIFYTOKEN ${TOKEN}`, Accept: 'application/json, text/plain, */*' };
  let payload = body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(json);
  } else if (contentType) headers['Content-Type'] = contentType;
  let res;
  try {
    res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    fail(`${method} ${path}: no se pudo conectar con ScanCentral DAST (${e.cause?.code || e.message})`);
  }
  const text = await res.text();
  if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    fail(`${method} ${path}: respuesta que no es JSON`);
  }
}

function serverPort(u) {
  const url = new URL(u);
  return `${url.hostname}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
}

function byName(items, name, what) {
  const hit = (items || []).find((i) => i.name === name);
  if (!hit) {
    const names =
      (items || [])
        .map((i) => i.name)
        .slice(0, 20)
        .join(', ') || 'ninguna';
    fail(`No existe ${what} "${name}" en ScanCentral DAST (encontradas: ${names})`);
  }
  return hit.id;
}

async function upload(versionId, file, name, extension, fileType, path) {
  const bytes = readFileSync(file);
  const session = await api('POST', '/api/v2/application-version-binary-files/upload-session', {
    json: {
      applicationVersionId: Number(versionId),
      fileName: name,
      fileExtension: extension,
      fileType,
      fileLength: statSync(file).size,
    },
  });
  if (!session.id) fail(`No se pudo abrir la sesión de carga de ${name}`);
  return api('POST', path, {
    query: { applicationVersionId: versionId, sessionId: session.id, offset: 0 },
    body: bytes,
    contentType: 'application/json, application/x-www-form-urlencoded',
  });
}

function prepareCollection(src, out) {
  let text = readFileSync(src, 'utf8');
  const vars = { baseUrl: START_URL, environment: env.ENVIRONMENT || 'qa', serviceName: env.SERVICE_NAME || '' };
  for (const [k, v] of Object.entries(vars)) text = text.split(`{{${k}}}`).join(v);
  text = text.split('URLBASE').join(START_URL);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    fail(`${src} no es JSON válido: ${e.message}`);
  }
  if (!/schema\.getpostman\.com\/json\/collection\/v2\.[01]/.test(parsed?.info?.schema || '')) {
    fail(`${src} no es una colección de Postman v2.0 o v2.1`);
  }
  const left = [...new Set(text.match(/\{\{[A-Za-z0-9_.-]+\}\}/g) || [])];
  if (left.length) {
    console.log(
      `::warning::La colección usa variables que la plataforma no define (${left.join(', ')}): ScanCentral no ejecuta los scripts de Postman`,
    );
  }
  writeFileSync(out, text);
}

async function main() {
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._-]+)*$/.test(BASE)) fail('scdast-url debe ser https');
  if (!TOKEN) fail('Falta ssc-token (secret FORTIFY_SSC_TOKEN)');
  const limit = timeoutMs(env.TIMEOUT);
  const work = env.RUNNER_TEMP || '.';
  const name = `${(env.GITHUB_REPOSITORY || 'repo').split('/').pop()}-${env.GITHUB_RUN_ID || 'local'}-${env.GITHUB_RUN_ATTEMPT || '1'}`;

  const apps = await api('GET', '/api/v2/applications/application-summary-list', {
    query: { nameFilter: env.APPLICATION, limit: 100 },
  });
  const appId = byName(apps.items, env.APPLICATION, 'la aplicación');
  const versions = await api('GET', `/api/v2/applications/${appId}/application-version-summary-list`, {
    query: { nameFilter: env.APPLICATION_VERSION, limit: 100 },
  });
  const versionId = byName(versions.items, env.APPLICATION_VERSION, 'la versión');
  console.log(`Aplicación ${env.APPLICATION} (${appId}) · versión ${env.APPLICATION_VERSION} (${versionId})`);

  const xml = join(work, 'scdast-ScanSettings.xml');
  writeFileSync(
    xml,
    readFileSync(env.SETTINGS_XML, 'utf8')
      .split('URLBASE')
      .join(START_URL)
      .split('SERVERPORT')
      .join(serverPort(START_URL)),
  );
  const collection = join(work, 'scdast-collection.json');
  prepareCollection(env.COLLECTION, collection);

  const parsed = await upload(
    versionId,
    xml,
    'ScanSettings.xml',
    '.xml',
    5,
    '/api/v2/application-version-scan-settings/parse-scan-settings-xml',
  );
  const settings = parsed.applicationVersionScanSettings;
  if (!settings?.scanSettings) fail('ScanCentral no devolvió los settings del ScanSettings.xml');
  const uploaded = await upload(
    versionId,
    collection,
    'collection.json',
    '.json',
    8,
    '/api/v2/application-version-binary-files/upload',
  );
  if (!uploaded.id) fail('ScanCentral no devolvió el id de la colección cargada');
  const postman = await api('POST', `/api/v2/application-versions/${versionId}/build-postman-auth-settings`, {
    json: { postmanCollectionBinaryFileIds: [uploaded.id] },
  });
  if (!postman.postmanAuthSettings) fail('ScanCentral no pudo procesar la colección de Postman');

  settings.name = name;
  settings.applicationVersionId = versionId;
  settings.scanSettings.postmanAuthSettings = postman.postmanAuthSettings;
  settings.scanSettings.postmanCollectionBinaryFileIds = [uploaded.id];
  settings.scanSettings.startUrls = [START_URL];
  const created = await api('POST', '/api/v2/application-version-scan-settings', { json: settings });
  if (!created.cicdToken) fail('ScanCentral no devolvió el CI/CD token de los settings creados');

  const scan = await api('POST', '/api/v2/scans/start-scan-cicd', { json: { cicdToken: created.cicdToken, name } });
  if (!scan.id) fail('ScanCentral no devolvió el id del escaneo');
  console.log(`Escaneo ScanCentral DAST ${scan.id} (${name}) con la colección ${env.COLLECTION} sobre ${START_URL}`);

  const started = Date.now();
  let s = {};
  const record = (result) => {
    if (!env.SUMMARY_FILE) return;
    writeFileSync(
      env.SUMMARY_FILE,
      JSON.stringify({
        mode: 'collection',
        scanId: scan.id,
        name,
        target: START_URL,
        collection: env.COLLECTION,
        application: env.APPLICATION,
        applicationVersion: env.APPLICATION_VERSION,
        versionId,
        result,
        elapsedSeconds: Math.round((Date.now() - started) / 1000),
        item: s,
      }),
    );
  };
  record('started');
  const deadline = Date.now() + limit;
  let result = '';
  while (!result) {
    if (Date.now() > deadline) fail(`El escaneo ${scan.id} no terminó en ${env.TIMEOUT}: revísalo en ScanCentral DAST`);
    s = (await api('GET', `/api/v2/scans/${scan.id}/scan-summary`)).item || {};
    const status = s.scanStatusTypeDescription;
    const publish = s.publishStatusTypeDescription;
    console.log(`Escaneo ${scan.id}: ${status} · ${publish} · ${s.requestCount ?? 0} requests`);
    record('running');
    if (publish === 'Published') result = 'published';
    else if (status === 'Complete' && publish === 'NotPublished') {
      if (!s.requestCount)
        fail(`El escaneo ${scan.id} terminó sin requests: revisa la colección y la URL ${START_URL}`);
      await api('POST', `/api/v2/scans/${scan.id}/scan-action`, { json: { scanActionType: 5 } });
      result = 'published';
    } else if (['Interrupted', 'FailedToStart'].includes(status)) {
      fail(`El escaneo ${scan.id} quedó en ${status}`);
    } else if (status === 'Paused') {
      await api('POST', `/api/v2/scans/${scan.id}/scan-action`, { json: { scanActionType: 6 } });
      fail(`El escaneo ${scan.id} quedó en pausa: no pudo consumir la colección con respuestas 200`);
    } else await new Promise((r) => setTimeout(r, POLL_MS));
  }

  s = (await api('GET', `/api/v2/scans/${scan.id}/scan-summary`)).item || s;
  record('published');
}

await main();
