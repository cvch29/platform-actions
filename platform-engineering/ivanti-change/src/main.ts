import * as core from '@actions/core';

import { fail, run, runUrl, sleep } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { choice, int, list, str } from '@platform-actions/lib/inputs';

import { decide, DEFAULT_CLOSE_FIELDS, DEFAULT_OPEN_FIELDS, parseTemplate, render, type Vars } from './template.js';

interface Ctx {
  url: string;
  headers: Record<string, string>;
}

const STATUS_FIELD = 'Status';

function vars(extra: Vars = {}): Vars {
  return {
    service: core.getInput('service-name'),
    version: core.getInput('version'),
    environment: core.getInput('environment'),
    description: core.getInput('description'),
    repository: process.env.GITHUB_REPOSITORY ?? '',
    sha: process.env.GITHUB_SHA ?? '',
    actor: process.env.GITHUB_TRIGGERING_ACTOR ?? process.env.GITHUB_ACTOR ?? '',
    run_url: runUrl(),
    ...extra,
  };
}

function template(input: string, fallback: object): Record<string, unknown> {
  try {
    return parseTemplate(core.getInput(input), fallback);
  } catch (e) {
    fail(`${input}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function renderOrFail(t: unknown, v: Vars): unknown {
  try {
    return render(t, v);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

async function open(c: Ctx): Promise<void> {
  const fields = renderOrFail(template('fields-json', DEFAULT_OPEN_FIELDS), vars());
  const res = await request<Record<string, unknown>>(c.url, { method: 'POST', headers: c.headers, body: fields });
  const id = String(res.RecId ?? '');
  const number = String(res.ChangeNumber ?? res.ChangeId ?? '');
  if (!/^[A-F0-9]{32}$/i.test(id)) fail(`Ivanti no devolvió el RecId del cambio: ${JSON.stringify(res).slice(0, 200)}`);
  core.setOutput('change-id', id);
  core.setOutput('change-number', number);
  core.setOutput('status', String(res[STATUS_FIELD] ?? ''));
  await core.summary
    .addHeading(`Ivanti · cambio ${number || id} abierto`, 3)
    .addRaw(`Estado: ${String(res[STATUS_FIELD] ?? '-')}`, true)
    .write();
}

async function current(c: Ctx, id: string): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(`${c.url}('${id}')`, { headers: c.headers });
}

async function waitApproval(c: Ctx, id: string): Promise<void> {
  const approved = list(core.getInput('approved-statuses'));
  const rejected = list(core.getInput('rejected-statuses'));
  const timeout = int('timeout-minutes', 1, 1440);
  const deadline = Date.now() + timeout * 60_000;
  for (;;) {
    const ch = await current(c, id);
    const status = String(ch[STATUS_FIELD] ?? '');
    core.setOutput('status', status);
    const d = decide(status, approved, rejected);
    if (d === 'approved') {
      core.info(`Cambio aprobado (${status})`);
      await core.summary.addRaw(`Ivanti · cambio ${String(ch.ChangeNumber ?? id)} aprobado (${status})`, true).write();
      return;
    }
    if (d === 'rejected')
      fail(`Cambio ${String(ch.ChangeNumber ?? id)} rechazado en Ivanti (${status}): no se despliega`);
    if (Date.now() > deadline)
      fail(`Cambio ${String(ch.ChangeNumber ?? id)} sin aprobación en ${timeout} min (estado ${status})`);
    core.info(`Esperando aprobación del cambio (estado ${status})…`);
    await sleep(60_000);
  }
}

async function close(c: Ctx, id: string): Promise<void> {
  const result = choice('result', ['success', 'failure', 'cancelled'] as const);
  const status = {
    success: core.getInput('success-status'),
    failure: core.getInput('failure-status'),
    cancelled: core.getInput('cancelled-status'),
  }[result];
  const fields = renderOrFail(
    template('close-fields-json', DEFAULT_CLOSE_FIELDS),
    vars({
      result: { success: 'exitoso', failure: 'fallido', cancelled: 'cancelado' }[result],
      status,
      notes: core.getInput('notes'),
    }),
  );
  await request(`${c.url}('${id}')`, { method: 'PATCH', headers: c.headers, body: fields });
  core.setOutput('status', status);
  await core.summary.addRaw(`Ivanti · cambio ${id} cerrado: ${status} (${result})`, true).write();
}

async function main(): Promise<void> {
  const operation = choice('operation', ['open', 'wait-approval', 'close'] as const);
  const object = str('business-object', {
    required: true,
    pattern: /^[A-Za-z_]{2,40}$/,
    message: 'business-object inválido',
  });
  const c: Ctx = {
    url: `${baseUrl(str('base-url', { required: true }), 'base-url')}/api/odata/businessobject/${object}`,
    headers: { authorization: `rest_api_key=${str('api-key', { required: true })}` },
  };
  try {
    if (operation === 'open') return await open(c);
    const id = str('change-id', {
      required: true,
      pattern: /^[A-Fa-f0-9]{32}$/,
      message: 'change-id debe ser el RecId (32 hex) devuelto por open',
    });
    if (operation === 'wait-approval') return await waitApproval(c, id);
    return await close(c, id);
  } catch (e) {
    if (e instanceof HttpError) fail(`Ivanti respondió HTTP ${e.status} (${operation}): ${e.body.slice(0, 300)}`);
    throw e;
  }
}

run(main);
