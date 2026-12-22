import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, orNull, type GitHub } from '@platform-actions/lib/github';
import { int, list, RX, str } from '@platform-actions/lib/inputs';

import {
  add,
  deploymentsOf,
  emptyTally,
  ENVS,
  isEmpty,
  successRate,
  tally,
  type Env,
  type Tally,
} from './deployments.js';
import { dora, hours, median, perWeek, rate, versionOf, type Dora, type Run } from './dora.js';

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
      id: r.id,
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
  const envRows: { repo: string; env: Env; t: Tally }[] = [];
  const totals: Record<Env, Tally> = { dev: emptyTally(), qa: emptyTally(), prod: emptyTally() };
  const allLeads: number[] = [];
  for (const repo of repos) {
    const runs = [...(await runsOf(gh, org, repo, 'prod', since)), ...(await runsOf(gh, org, repo, 'rollback', since))];
    const rollbackRuns = new Set(runs.filter((r) => r.kind === 'rollback').map((r) => r.id));
    const byEnv = tally(await deploymentsOf(gh, org, repo, new Date(`${since}T00:00:00Z`)), rollbackRuns);
    for (const env of ENVS) {
      if (isEmpty(byEnv[env])) continue;
      envRows.push({ repo, env, t: byEnv[env] });
      totals[env] = add(totals[env], byEnv[env]);
    }
    if (!runs.length && isEmpty(byEnv.prod)) continue;
    const leads = await leadTimes(gh, org, repo, runs);
    rows.push({ repo, m: dora(runs, leads, days, byEnv.prod.success) });
    allLeads.push(...leads);
  }
  const deploys = totals.prod.success;
  const cfr = rate(
    rows.reduce((n, r) => n + r.m.reverted, 0),
    rows.reduce((n, r) => n + r.m.prodRuns, 0),
  );
  rows.sort((a, b) => b.m.deploys - a.m.deploys);
  envRows.sort((a, b) => a.repo.localeCompare(b.repo) || ENVS.indexOf(a.env) - ENVS.indexOf(b.env));

  const pct = (n: number | null): string => (n === null ? '—' : `${n} %`);
  const envLine = (env: Env, t: Tally): string =>
    `${env}: ${t.success} exitosos · ${t.failure} fallidos · ${pct(successRate(t))} de éxito · ${t.rollbacks} rollbacks`;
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
    .addRaw(
      'Despliegues = deployments exitosos en prod, sin rollbacks. Fallo = despliegue revertido con rollback (runs de workflow-prod y workflow-rollback; GitHub devuelve como máximo 100 runs por workflow).',
      true,
    )
    .addHeading('Despliegues por ambiente', 3)
    .addTable([
      ['Repositorio', 'Ambiente', 'Exitosos', 'Fallidos', 'Rollbacks', 'Éxito', 'En curso', 'Sin resultado'].map(
        (data) => ({ data, header: true }),
      ),
      ...envRows.map(({ repo, env, t }) => [
        repo,
        env,
        String(t.success),
        String(t.failure),
        String(t.rollbacks),
        pct(successRate(t)),
        String(t.pending),
        String(t.unknown),
      ]),
      ...ENVS.map((env) => [
        '<b>Total</b>',
        env,
        String(totals[env].success),
        String(totals[env].failure),
        String(totals[env].rollbacks),
        pct(successRate(totals[env])),
        String(totals[env].pending),
        String(totals[env].unknown),
      ]),
    ])
    .addRaw(
      'Fuente: API de Deployments. Un deployment por job de despliegue (deploy, store, firebase en dev, publish de librería, rollback y halt); build, package, API y aprobación usan el environment con deployment: false. Éxito = exitosos / (exitosos + fallidos). Rollback = deployment creado por un run de workflow-rollback. React Native suma un deployment por plataforma.',
      true,
    )
    .write();
  core.setOutput('deploys', deploys);
  core.setOutput('json', JSON.stringify(rows.map((r) => ({ repository: r.repo, ...r.m }))));
  core.setOutput(
    'deployments',
    JSON.stringify(
      envRows.map(({ repo, env, t }) => ({ repository: repo, environment: env, ...t, successRate: successRate(t) })),
    ),
  );
  core.setOutput(
    'facts',
    [
      `Despliegues a prod: ${deploys} (${perWeek(deploys, days)}/semana)`,
      `Lead time: ${hours(median(allLeads))}`,
      `Tasa de fallos: ${pct(cfr)}`,
      ...ENVS.map((env) => envLine(env, totals[env])),
      `Servicios con actividad: ${new Set([...rows.map((r) => r.repo), ...envRows.map((r) => r.repo)]).size}`,
    ].join('\n'),
  );
}

run(main);
