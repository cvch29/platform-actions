import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, orNull } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';

import { addException, blocking, instant, parseFreezes, prune, upsert, type Freeze } from './freeze.js';

const VARIABLE = 'DEPLOY_FREEZE';

function tryOrFail<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

async function main(): Promise<void> {
  const operation = choice('operation', ['check', 'enable', 'except', 'disable'] as const);
  const now = new Date();

  if (operation === 'check') {
    const repo = workflowRepo().split('/')[1] ?? '';
    const hits = blocking(
      tryOrFail(() => parseFreezes(core.getInput('freeze-json'))),
      now,
      repo,
    );
    core.setOutput('frozen', hits.length > 0);
    if (hits.length)
      fail(
        `Producción congelada: ${hits.map((f) => `${f.reason || f.id} (hasta ${f.to})`).join('; ')}. Excepciones: equipo de plataforma`,
      );
    core.info('Sin congelamiento vigente');
    return;
  }

  const org = str('organization', { required: true, pattern: RX.org });
  const gh = client(str('token', { required: true }));
  const id = str('id', { required: true, pattern: RX.kebab, message: 'id inválido (kebab-case, 3-30)' });
  const current = await orNull(gh.rest.actions.getOrgVariable({ org, name: VARIABLE }));
  let list = prune(
    tryOrFail(() => parseFreezes(current?.value ?? '')),
    now,
  );

  if (operation === 'enable') {
    const f: Freeze = {
      id,
      from: str('from', { required: true }),
      to: str('to', { required: true }),
      reason: str('reason', {
        required: true,
        pattern: /^[^\r\n]{10,200}$/,
        message: 'reason entre 10 y 200 caracteres',
      }),
      by: core.getInput('by'),
      exceptions: [],
    };
    tryOrFail(() => {
      if (instant(f.to, 'to') <= instant(f.from, 'from')) throw new Error('to debe ser posterior a from');
      if (instant(f.to, 'to') <= now) throw new Error('to ya pasó');
    });
    list = upsert(list, f);
  } else if (operation === 'except') {
    list = tryOrFail(() => addException(list, id, str('repository', { required: true, pattern: RX.repoName })));
  } else {
    if (!list.some((f) => f.id === id)) fail(`No existe la ventana ${id}`);
    list = list.filter((f) => f.id !== id);
  }

  const value = JSON.stringify(list);
  if (current) await gh.rest.actions.updateOrgVariable({ org, name: VARIABLE, value, visibility: 'all' });
  else await gh.rest.actions.createOrgVariable({ org, name: VARIABLE, value, visibility: 'all' });
  core.setOutput('freezes', value);
  await core.summary
    .addHeading('Congelamiento de producción', 3)
    .addTable([
      ['Id', 'Desde', 'Hasta', 'Motivo', 'Excepciones'].map((data) => ({ data, header: true })),
      ...list.map((f) => [f.id, f.from, f.to, f.reason, f.exceptions.join(', ') || '—']),
    ])
    .write();
}

run(main);
