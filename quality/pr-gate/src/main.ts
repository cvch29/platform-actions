import * as core from '@actions/core';
import { context } from '@actions/github';

import { fail, run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { bool, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { stickyComment } from '@platform-actions/lib/pulls';

import { parseJobs, passed, render, rows, sonar, type Job } from './render.js';

const MARKER = '<!-- platform:pr-gate -->';

async function main(): Promise<void> {
  let needs: Record<string, { result?: string; outputs?: Record<string, string> }>;
  try {
    needs = JSON.parse(str('needs', { required: true })) as typeof needs;
  } catch {
    fail('needs debe ser el JSON de toJSON(needs)');
  }
  if (typeof needs !== 'object' || needs === null || Array.isArray(needs)) fail('needs debe ser un objeto');
  let pipeline;
  try {
    pipeline = parseJobs(str('jobs', { required: true }));
  } catch (e) {
    fail(message(e));
  }
  const app = str('app-changed', { pattern: /^(true|false)$/, message: 'app-changed debe ser true|false' });
  const sonarHost = str('sonar-host-url');
  const sonarKey = str('sonar-project-key', {
    pattern: /^[A-Za-z0-9_.:-]{1,400}$/,
    message: 'sonar-project-key inválido',
  });
  const postComment = bool('comment');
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
    log.warn(
      `No se pudo leer el detalle de los jobs del run (${message(e)}); el resumen solo muestra el resultado por job`,
    );
  }

  const pr = context.payload.pull_request;
  const ok = passed(needs);
  const ref = context.ref.replace(/^refs\/(heads|tags)\//, '');
  const runUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
  const analysis = sonar(needs, sonarHost, sonarKey, { pr: pr?.number, ref });
  if (analysis?.detail)
    try {
      const { data } = await gh.rest.actions.listWorkflowRunArtifacts({
        ...context.repo,
        run_id: context.runId,
        name: 'sonar-report',
      });
      const id = Math.max(0, ...data.artifacts.filter((a) => !a.expired).map((a) => a.id));
      if (id) analysis.reportUrl = `${runUrl}/artifacts/${id}`;
    } catch (e) {
      core.info(`Sin enlace al reporte de Sonar: ${message(e)}`);
    }
  const rs = rows(pipeline, needs, jobs, app, context.eventName);
  const md = render(
    rs,
    ok,
    {
      event: context.eventName,
      ref,
      sha: (pr?.head as { sha?: string } | undefined)?.sha ?? context.sha,
      pr: pr?.number,
      title: pr?.title as string | undefined,
      head: (pr?.head as { ref?: string } | undefined)?.ref,
      base: (pr?.base as { ref?: string } | undefined)?.ref,
      author: (pr?.user as { login?: string } | undefined)?.login,
      runNumber: context.runNumber,
      attempt: context.runAttempt,
      runUrl: `${runUrl}/attempts/${context.runAttempt}`,
      sonar: analysis,
    },
    withJobs,
  );
  await core.summary.addRaw(md, true).write();
  if (postComment && pr?.number)
    try {
      await stickyComment(gh, context.repo.owner, context.repo.repo, pr.number, MARKER, md);
      core.info(`Resumen publicado en el PR #${pr.number}`);
    } catch (e) {
      log.warn(
        `No se pudo comentar el resumen en el PR (${message(e)}); requiere pull-requests write (los PR desde forks no lo tienen)`,
      );
    }

  for (const r of rs.filter((x) => x.result === 'failure' || x.result === 'cancelled'))
    core.error(`${r.name}: ${r.result}`, { title: 'PR gate' });
  if (needs.validation?.result !== 'success') fail('La validación del pipeline falló');
  if (!ok) fail('Uno o más checks del PR fallaron o fueron cancelados');
  core.info('PR gate aprobado');
}

run(main);
