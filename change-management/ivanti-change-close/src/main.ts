import * as core from '@actions/core';

import { fail, run, runUrl } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { choice, str } from '@platform-actions/lib/inputs';
import {
  CHANGE_ID_RX,
  DEFAULT_CLOSE_FIELDS,
  ivantiClient,
  parseTemplate,
  pipelineVars,
  render,
  type IvantiClient,
} from '@platform-actions/lib/ivanti';

async function main(): Promise<void> {
  const id = str('change-id', {
    required: true,
    pattern: CHANGE_ID_RX,
    message: 'change-id debe ser el RecId (32 hex) devuelto por ivanti-change-open',
  });
  const result = choice('result', ['success', 'failure', 'cancelled'] as const);
  const status = {
    success: core.getInput('success-status'),
    failure: core.getInput('failure-status'),
    cancelled: core.getInput('cancelled-status'),
  }[result];
  let c: IvantiClient;
  let fields: unknown;
  try {
    c = ivantiClient(
      baseUrl(str('base-url', { required: true }), 'base-url'),
      core.getInput('business-object'),
      str('api-key', { required: true }),
    );
    fields = render(
      parseTemplate(core.getInput('close-fields-json'), DEFAULT_CLOSE_FIELDS),
      pipelineVars(
        {
          service: core.getInput('service-name'),
          version: core.getInput('version'),
          environment: core.getInput('environment'),
          description: core.getInput('description'),
        },
        runUrl(),
        {
          result: { success: 'exitoso', failure: 'fallido', cancelled: 'cancelado' }[result],
          status,
          notes: core.getInput('notes'),
        },
      ),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  try {
    await request(`${c.url}('${id}')`, { method: 'PATCH', headers: c.headers, body: fields });
  } catch (e) {
    if (e instanceof HttpError) fail(`Ivanti respondió HTTP ${e.status} (close): ${e.body.slice(0, 300)}`);
    throw e;
  }
  core.setOutput('status', status);
  await core.summary.addRaw(`Ivanti · cambio ${id} cerrado: ${status} (${result})`, true).write();
}

run(main);
