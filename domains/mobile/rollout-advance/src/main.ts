import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { HttpError } from '@platform-actions/lib/http';
import { choice, int, str } from '@platform-actions/lib/inputs';

import { apply, decide, parseSteps, type Decision } from './decide.js';
import { accessToken, Publisher, vitals } from './google.js';

function percent(name: string): number {
  const n = Number(
    str(name, { required: true, pattern: /^\d{1,2}(\.\d{1,3})?$/, message: `${name} debe ser un porcentaje` }),
  );
  return n / 100;
}

async function main(): Promise<void> {
  const pkg = str('package-name', { required: true, pattern: /^[a-zA-Z][\w]*(\.[\w]+)+$/ });
  const mode = choice('mode', ['report', 'auto'] as const);
  const limits = {
    maxCrash: percent('max-crash-percent'),
    maxAnr: percent('max-anr-percent'),
    haltFactor: 2,
    minUsers: int('min-users', 1, 1_000_000),
  };
  let steps: number[];
  try {
    steps = parseSteps(core.getInput('steps'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const days = int('days', 1, 14);

  const token = await accessToken(str('service-account-json', { required: true }));
  const play = new Publisher(token, pkg);
  let saved = false;
  try {
    const releases = await play.production();
    const active = releases.find((r) => r.status === 'inProgress');
    if (!active) {
      core.notice('No hay un rollout escalonado en curso en producción');
      core.setOutput('decision', 'none');
      return;
    }
    const version = active.name ?? active.versionCodes?.[0] ?? '';
    const code =
      [...(active.versionCodes ?? [])].sort((a, b) => Number(b) - Number(a))[0] ??
      fail('El rollout no tiene versionCode');
    if (!/^\d+$/.test(code)) fail('versionCode inválido');
    const current = active.userFraction ?? 1;
    const health = await vitals(token, pkg, code, days);
    const d: Decision = decide(health, current, steps, limits);
    const text =
      d.action === 'advance' ? `avanzar de ${current * 100} % a ${d.to * 100} %` : `${d.action}: ${d.reason}`;
    core.setOutput('decision', d.action);
    core.setOutput('version', version);
    core.setOutput('detail', text);
    if (mode === 'auto' && (d.action === 'advance' || d.action === 'halt')) {
      await play.save(apply(releases, d.action === 'advance' ? d : { action: 'halt' }));
      saved = true;
    }
    core.setOutput('applied', saved);
    await core.summary
      .addHeading(`Rollout de ${pkg} ${version}`, 3)
      .addRaw(`Decisión: ${text}${saved ? ' (aplicada)' : mode === 'report' ? ' (solo recomendación)' : ''}`, true)
      .write();
  } catch (e) {
    if (e instanceof HttpError) fail(`Google Play respondió HTTP ${e.status}: ${e.body.slice(0, 300)}`);
    throw e;
  } finally {
    if (!saved) await play.discard();
  }
}

run(main);
