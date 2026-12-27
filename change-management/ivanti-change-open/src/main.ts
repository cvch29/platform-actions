import * as core from '@actions/core';

import { fail, run, runUrl } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { str } from '@platform-actions/lib/inputs';
import {
  DEFAULT_OPEN_FIELDS,
  ivantiClient,
  parseTemplate,
  pipelineVars,
  render,
  STATUS_FIELD,
  type IvantiClient,
} from '@platform-actions/lib/ivanti';

async function main(): Promise<void> {
  let fields: unknown;
  let c: IvantiClient;
  try {
    c = ivantiClient(
      baseUrl(str('base-url', { required: true }), 'base-url'),
      core.getInput('business-object'),
      str('api-key', { required: true }),
    );
    fields = render(
      parseTemplate(core.getInput('fields-json'), DEFAULT_OPEN_FIELDS),
      pipelineVars(
        {
          service: core.getInput('service-name'),
          version: core.getInput('version'),
          environment: core.getInput('environment'),
          description: core.getInput('description'),
        },
        runUrl(),
      ),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  try {
    const res = await request<Record<string, unknown>>(c.url, { method: 'POST', headers: c.headers, body: fields });
    const id = String(res.RecId ?? '');
    const number = String(res.ChangeNumber ?? res.ChangeId ?? '');
    if (!/^[A-F0-9]{32}$/i.test(id))
      fail(`Ivanti no devolvió el RecId del cambio: ${JSON.stringify(res).slice(0, 200)}`);
    core.setOutput('change-id', id);
    core.setOutput('change-number', number);
    core.setOutput('status', String(res[STATUS_FIELD] ?? ''));
    await core.summary
      .addHeading(`Ivanti · cambio ${number || id} abierto`, 3)
      .addRaw(`Estado: ${String(res[STATUS_FIELD] ?? '-')}`, true)
      .write();
  } catch (e) {
    if (e instanceof HttpError) fail(`Ivanti respondió HTTP ${e.status} (open): ${e.body.slice(0, 300)}`);
    throw e;
  }
}

run(main);
