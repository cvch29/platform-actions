import * as core from '@actions/core';
import { context } from '@actions/github';

import { fail, run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { str } from '@platform-actions/lib/inputs';

import { parseStages, passed, render, rows, type Job } from './render.js';

async function main(): Promise<void> {
  let needs: Record<string, { result?: string }>;
  try {
    needs = JSON.parse(str('needs', { required: true })) as Record<string, { result?: string }>;
  } catch {
    fail('needs debe ser el JSON de toJSON(needs)');
  }
  if (typeof needs !== 'object' || needs === null || Array.isArray(needs)) fail('needs debe ser un objeto');
  let stages;
  try {
    stages = parseStages(str('stages', { required: true }));
  } catch (e) {
    fail(message(e));
  }
  const app = str('app-changed', { pattern: /^(true|false)$/, message: 'app-changed debe ser true|false' });
  const gh = client(str('github-token', { required: true }));

  let jobs: Job[] = [];
  let withJobs = true;
  try {
    jobs = (await gh.paginate(gh.rest.actions.listJobsForWorkflowRunAttempt, {
      ...context.repo,
      run_id: context.runId,
      attempt_number: context.runAttempt,
      per_page: 100,
    })) as Job[];
  } catch (e) {
    withJobs = false;
    core.warning(
      `No se pudo leer el detalle de los jobs del run (${message(e)}); el resumen solo muestra el resultado por etapa`,
    );
  }

  const pr = context.payload.pull_request;
  const ok = passed(needs);
  const rs = rows(stages, needs, jobs, app, context.eventName);
  const md = render(
    rs,
    ok,
    {
      event: context.eventName,
      ref: context.ref.replace(/^refs\/(heads|tags)\//, ''),
      sha: (pr?.head as { sha?: string } | undefined)?.sha ?? context.sha,
      pr: pr?.number,
      title: pr?.title as string | undefined,
      head: (pr?.head as { ref?: string } | undefined)?.ref,
      base: (pr?.base as { ref?: string } | undefined)?.ref,
      author: (pr?.user as { login?: string } | undefined)?.login,
      runNumber: context.runNumber,
      attempt: context.runAttempt,
      runUrl: `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}/attempts/${context.runAttempt}`,
    },
    withJobs,
  );
  await core.summary.addRaw(md, true).write();

  for (const r of rs.filter((x) => x.result === 'failure' || x.result === 'cancelled'))
    core.error(`${r.name}: ${r.result}`, { title: 'PR gate' });
  if (needs.validation?.result !== 'success') fail('La validación del pipeline falló');
  if (!ok) fail('Uno o más checks del PR fallaron o fueron cancelados');
  core.info('PR gate aprobado');
}

run(main);
