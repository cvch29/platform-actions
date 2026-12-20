import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, orNull, type GitHub } from '@platform-actions/lib/github';
import { int, list, RX, str } from '@platform-actions/lib/inputs';

import { dora, hours, versionOf, type Dora, type Run } from './dora.js';

async function runsOf(gh: GitHub, owner: string, repo: string, kind: Run['kind'], since: string): Promise<Run[]> {
  const data = await orNull(
    gh.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: `workflow-${kind}.yml`,
      created: `>=${since}`,
      per_page: 100,
    }),
  );
  return (data?.workflow_runs ?? [])
    .filter((r) => r.status === 'completed')
    .map((r) => ({
      kind,
      ok: r.conclusion === 'success',
      end: new Date(r.updated_at),
      version: versionOf(r.display_title),
    }));
}

async function leadTimes(gh: GitHub, owner: string, repo: string, runs: Run[]): Promise<number[]> {
  const deployed = runs
    .filter((r) => r.kind === 'prod' && r.ok && r.version)
    .sort((a, b) => a.end.getTime() - b.end.getTime());
  const out: number[] = [];
  for (let i = 1; i < deployed.length; i++) {
    const [prev, cur] = [deployed[i - 1]!, deployed[i]!];
    if (prev.version === cur.version) continue;
    const cmp = await orNull(
      gh.rest.repos.compareCommitsWithBasehead({
        owner,
        repo,
        basehead: `${prev.version}...${cur.version}`,
        per_page: 100,
      }),
    );
    for (const c of cmp?.commits ?? []) {
      const date = c.commit.author?.date;
      if (date) out.push(Math.max(0, (cur.end.getTime() - new Date(date).getTime()) / 3_600_000));
    }
  }
  return out;
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const days = int('days', 7, 180);
  const gh = client(str('token', { required: true }));
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const repos = list(core.getInput('repositories'));
  for (const r of repos) if (!RX.repoName.test(r)) fail(`repositorio inválido: ${r}`);
  if (!repos.length) fail('Falta repositories');

  const rows: { repo: string; m: Dora }[] = [];
  const allRuns: Run[] = [];
  const allLeads: number[] = [];
  for (const repo of repos) {
    const runs = [...(await runsOf(gh, org, repo, 'prod', since)), ...(await runsOf(gh, org, repo, 'rollback', since))];
    if (!runs.length) continue;
    const leads = await leadTimes(gh, org, repo, runs);
    rows.push({ repo, m: dora(runs, leads, days) });
    allLeads.push(...leads);
    allRuns.push(...runs);
  }
  const deploys = rows.reduce((n, r) => n + r.m.deploys, 0);
  const failed = rows.reduce((n, r) => n + Math.round(((r.m.changeFailureRate ?? 0) / 100) * r.m.deploys), 0);
  const cfr = deploys ? Math.round((failed / deploys) * 1000) / 10 : null;
  const total = dora(allRuns, allLeads, days);
  rows.sort((a, b) => b.m.deploys - a.m.deploys);

  const pct = (n: number | null): string => (n === null ? '—' : `${n} %`);
  await core.summary
    .addHeading(`Métricas DORA · últimos ${days} días`, 3)
    .addTable([
      [
        'Repositorio',
        'Despliegues',
        'Por semana',
        'Lead time (mediana)',
        'Fallos',
        'Recuperación',
        'Runs de prod no exitosos',
      ].map((data) => ({ data, header: true })),
      ...rows.map(({ repo, m }) => [
        repo,
        String(m.deploys),
        String(m.perWeek),
        hours(m.leadHours),
        pct(m.changeFailureRate),
        hours(m.restoreHours),
        String(m.failedRuns),
      ]),
    ])
    .addRaw('Fallo = despliegue revertido con rollback. GitHub devuelve como máximo 100 runs por workflow.', true)
    .write();
  core.setOutput('deploys', deploys);
  core.setOutput('json', JSON.stringify(rows.map((r) => ({ repository: r.repo, ...r.m }))));
  core.setOutput(
    'facts',
    [
      `Despliegues a prod: ${deploys} (${total.perWeek}/semana)`,
      `Lead time: ${hours(total.leadHours)}`,
      `Tasa de fallos: ${pct(cfr)}`,
      `Servicios con actividad: ${rows.length}`,
    ].join('\n'),
  );
}

run(main);
