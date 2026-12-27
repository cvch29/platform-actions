import * as core from '@actions/core';

import { fail, run, runUrl, sleep } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { bool, int, list, RX, str } from '@platform-actions/lib/inputs';

import { blocking, deploymentEvent, selector, type Problem } from './event.js';

async function main(): Promise<void> {
  const url = baseUrl(str('url', { required: true }), 'url');
  const token = str('api-token', { required: true });
  core.setSecret(token);
  const service = str('service-name', { required: true, pattern: RX.service });
  const environment = str('environment', { required: true, pattern: /^[a-z][a-z0-9-]{1,20}$/ });
  const version = str('version', { required: true });
  const verifyMinutes = int('verify-minutes', 0, 60);
  const failOnProblems = bool('fail-on-problems');
  const headers = { authorization: `Api-Token ${token}` };

  let entities: string;
  try {
    entities = selector(str('entity-selector', { required: true }), { service, environment });
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }

  const since = Date.now();
  const event = deploymentEvent(
    {
      service,
      version,
      environment,
      repository: process.env.GITHUB_REPOSITORY ?? '',
      sha: process.env.GITHUB_SHA ?? '',
      runUrl: runUrl(),
      actor: process.env.GITHUB_TRIGGERING_ACTOR ?? process.env.GITHUB_ACTOR ?? '',
    },
    entities,
  );
  try {
    const r = await request<{ reportCount: number; eventIngestResults?: { correlationId: string }[] }>(
      `${url}/api/v2/events/ingest`,
      { method: 'POST', headers, body: event, retry: true },
    );
    if (!r.reportCount) core.warning(`Dynatrace no encontró entidades para el selector: ${entities}`);
    else core.info(`Evento de despliegue registrado en ${r.reportCount} entidad(es)`);
    core.setOutput('correlation-id', r.eventIngestResults?.[0]?.correlationId ?? '');
  } catch (e) {
    if (e instanceof HttpError)
      fail(`Dynatrace respondió HTTP ${e.status} al registrar el evento: ${e.body.slice(0, 300)}`);
    throw e;
  }

  if (!verifyMinutes) return;
  core.info(`Observando ${verifyMinutes} min antes de revisar problemas…`);
  await sleep(verifyMinutes * 60_000);
  const q = new URLSearchParams({
    from: `now-${verifyMinutes + 5}m`,
    problemSelector: 'status("OPEN")',
    entitySelector: entities,
    fields: '+evidenceDetails',
    pageSize: '50',
  });
  const r = await request<{ problems: Problem[] }>(`${url}/api/v2/problems?${q}`, { headers });
  const found = blocking(r.problems, since, list(core.getInput('severities')));
  core.setOutput('problems', found.length);
  const s = core.summary.addHeading(`Dynatrace · ${service} ${version} (${environment})`, 3);
  if (!found.length) s.addRaw(`Sin problemas nuevos en ${verifyMinutes} min.`, true);
  else
    s.addTable([
      ['Problema', 'Severidad', 'Título'].map((h) => ({ data: h, header: true })),
      ...found.map((p) => [p.displayId, p.severityLevel, p.title]),
    ]);
  await s.write();
  if (found.length) {
    const msg = `Dynatrace abrió ${found.length} problema(s) después del despliegue: ${found.map((p) => `${p.displayId} ${p.title}`).join('; ')}`;
    if (failOnProblems) fail(msg);
    core.warning(msg);
  }
}

run(main);
