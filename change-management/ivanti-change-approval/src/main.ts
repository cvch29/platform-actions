import * as core from '@actions/core';

import { fail, run, sleep } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { int, list, str } from '@platform-actions/lib/inputs';
import { CHANGE_ID_RX, decide, ivantiClient, STATUS_FIELD, type IvantiClient } from '@platform-actions/lib/ivanti';

async function main(): Promise<void> {
  let c: IvantiClient;
  try {
    c = ivantiClient(
      baseUrl(str('base-url', { required: true }), 'base-url'),
      core.getInput('business-object'),
      str('api-key', { required: true }),
    );
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const id = str('change-id', {
    required: true,
    pattern: CHANGE_ID_RX,
    message: 'change-id debe ser el RecId (32 hex) devuelto por ivanti-change-open',
  });
  const approved = list(core.getInput('approved-statuses'));
  const rejected = list(core.getInput('rejected-statuses'));
  const timeout = int('timeout-minutes', 1, 1440);
  const deadline = Date.now() + timeout * 60_000;
  try {
    for (;;) {
      const ch = await request<Record<string, unknown>>(`${c.url}('${id}')`, { headers: c.headers });
      const status = String(ch[STATUS_FIELD] ?? '');
      const number = String(ch.ChangeNumber ?? id);
      core.setOutput('status', status);
      const d = decide(status, approved, rejected);
      if (d === 'approved') {
        core.info(`Cambio aprobado (${status})`);
        await core.summary.addRaw(`Ivanti · cambio ${number} aprobado (${status})`, true).write();
        return;
      }
      if (d === 'rejected') fail(`Cambio ${number} rechazado en Ivanti (${status}): no se despliega`);
      if (Date.now() > deadline) fail(`Cambio ${number} sin aprobación en ${timeout} min (estado ${status})`);
      core.info(`Esperando aprobación del cambio (estado ${status})…`);
      await sleep(60_000);
    }
  } catch (e) {
    if (e instanceof HttpError) fail(`Ivanti respondió HTTP ${e.status} (approval): ${e.body.slice(0, 300)}`);
    throw e;
  }
}

run(main);
