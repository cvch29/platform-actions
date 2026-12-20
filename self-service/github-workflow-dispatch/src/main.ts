import * as core from '@actions/core';
import { parse as parseYaml } from 'yaml';

import { fail, run, sleep } from '@platform-actions/lib/action';
import { client, exists, fileAt, message, orNull } from '@platform-actions/lib/github';
import { bool, int, RX, str } from '@platform-actions/lib/inputs';

import { validateDispatchInputs } from './inputs.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  const wf = str('workflow', {
    required: true,
    pattern: /^[A-Za-z0-9_.-]{1,100}\.ya?ml$/,
    message: 'workflow debe ser el nombre del archivo (ej. workflow-release.yml)',
  });
  let ref = str('ref', { pattern: /^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/, message: 'ref inválido' });
  const actor = str('actor', { pattern: /^[A-Za-z0-9-]+(\[bot\])?$/ });
  const wait = bool('wait');
  const waitMin = int('wait-minutes', 1, 120);
  const gh = client(str('token', { required: true }));

  let sent: Record<string, string>;
  try {
    const raw = JSON.parse(core.getInput('inputs-json') || '{}') as unknown;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || Object.keys(raw).length > 25)
      throw new Error();
    sent = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => {
        if (!/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/.test(k) || !['string', 'number', 'boolean'].includes(typeof v))
          throw new Error();
        return [k, String(v)];
      }),
    );
  } catch {
    fail('inputs-json debe ser un objeto JSON plano (máx. 25 claves; valores texto, número o booleano)');
  }

  ref ||= (await gh.rest.repos.get({ owner: org, repo })).data.default_branch;
  if (
    !(await exists(gh.rest.git.getRef({ owner: org, repo, ref: `heads/${ref}` }))) &&
    !(await exists(gh.rest.git.getRef({ owner: org, repo, ref: `tags/${ref}` })))
  )
    fail(`No existe la rama o tag '${ref}' en ${org}/${repo}`);
  const meta = await orNull(gh.rest.actions.getWorkflow({ owner: org, repo, workflow_id: wf }));
  if (!meta) fail(`No existe .github/workflows/${wf} en ${org}/${repo}`);
  if (meta.state !== 'active') fail(`El workflow ${wf} está ${meta.state}`);

  const text = (await fileAt(gh, org, repo, `.github/workflows/${wf}`, ref)) ?? fail(`No se pudo leer ${wf} en ${ref}`);
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    fail(`${wf} no es YAML válido en ${ref}`);
  }
  const problems = validateDispatchInputs(doc, sent);
  if (problems.length) {
    problems.forEach((p) => core.error(p));
    fail(`Inputs no válidos para ${wf}`);
  }

  const since = new Date(Date.now() - 30_000).toISOString();
  let runId = '';
  try {
    const res = await gh.request('POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches', {
      owner: org,
      repo,
      workflow_id: wf,
      ref,
      inputs: sent,
      return_run_details: true,
    });
    runId = String((res.data as { workflow_run_id?: number } | undefined)?.workflow_run_id ?? '');
  } catch (e) {
    fail(`GitHub rechazó el dispatch: ${message(e)}`);
  }
  if (!runId) {
    const bot =
      actor ||
      (await gh.rest.users
        .getAuthenticated()
        .then((r) => r.data.login)
        .catch(() => ''));
    for (let i = 0; i < 12 && !runId; i++) {
      await sleep(5000);
      const { data } = await gh.rest.actions.listWorkflowRuns({
        owner: org,
        repo,
        workflow_id: wf,
        event: 'workflow_dispatch',
        branch: ref,
        created: `>=${since}`,
        per_page: 10,
      });
      runId = String(data.workflow_runs.find((r) => !bot || r.triggering_actor?.login === bot)?.id ?? '');
    }
  }
  const url = runId ? `${process.env.GITHUB_SERVER_URL}/${org}/${repo}/actions/runs/${runId}` : '';
  core.setOutput('run-id', runId);
  core.setOutput('run-url', url);
  await core.summary
    .addHeading(`Workflow disparado · <code>${repo}/${wf}</code>`, 3)
    .addList([
      `Ref: <code>${ref}</code>`,
      `Inputs: <code>${JSON.stringify(sent)}</code>`,
      url ? `Run: ${url}` : 'Run: no se pudo identificar (ver Actions del repo)',
    ])
    .write();
  core.notice(`Disparado ${repo}/${wf} en ${ref}${url ? ` → ${url}` : ''}`);
  if (!wait || !runId) return;

  const end = Date.now() + waitMin * 60_000;
  for (;;) {
    const { data } = await gh.rest.actions.getWorkflowRun({ owner: org, repo, run_id: +runId });
    if (data.status === 'completed') {
      core.setOutput('conclusion', data.conclusion ?? '');
      await core.summary.addRaw(`- Conclusión: <code>${data.conclusion}</code>`, true).write();
      if (data.conclusion !== 'success') fail(`El run terminó en ${data.conclusion}`);
      return;
    }
    if (data.status === 'waiting') {
      core.notice('El run espera aprobación de un environment; se deja de esperar');
      core.setOutput('conclusion', 'waiting');
      await core.summary.addRaw('- Estado: ⏸️ esperando aprobación', true).write();
      return;
    }
    if (Date.now() > end) {
      core.setOutput('conclusion', 'timeout');
      fail(`El run sigue en ${data.status} tras ${waitMin} min`);
    }
    await sleep(20_000);
  }
}

run(main);
