import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec, getExecOutput } from '@actions/exec';
import { context } from '@actions/github';

import { fail, run } from '@platform-actions/lib/action';
import { git, out, requireFullHistory, revParse } from '@platform-actions/lib/git';
import { client, fileAt, type GitHub } from '@platform-actions/lib/github';
import { str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { stickyComment } from '@platform-actions/lib/pulls';

import { affected, commentBody, githubRepo, parseApp, redactSecrets, type App, type Result } from './diff.js';

const MARKER = '<!-- platform:gitops-diff -->';
const CHART = 'charts/microservice-base';

async function show(rev: string, path: string): Promise<string | null> {
  const r = await git(['show', `${rev}:${path}`], { allowFail: true });
  return r.ok ? r.out : null;
}

async function chartCommit(charts: string, revision: string): Promise<string> {
  for (const ref of [revision, `origin/${revision}`, `refs/tags/${revision}`]) {
    const sha = await revParse(ref, charts);
    if (sha) return sha;
  }
  const head = (await revParse('HEAD', charts)) ?? fail(`No hay commits en ${charts}`);
  log.warn(`chartRevision ${revision} no existe en platform-charts, se usa ${head.slice(0, 7)}`);
  return head;
}

async function render(rev: string, app: App, work: string, reader: GitHub, charts: string): Promise<string> {
  const appYaml = await show(rev, `envs/${app.env}/${app.service}/app.yml`);
  if (appYaml === null) return '';
  const spec = parseApp(appYaml);
  const dir = await mkdtemp(join(work, `${app.env}-${app.service}-`));

  const chartRef = await chartCommit(charts, spec.chartRevision);
  await exec('bash', ['-c', 'git -C "$CHARTS" archive "$REF" "$CHART" | tar -x -C "$DIR"'], {
    env: { ...(process.env as Record<string, string>), CHARTS: charts, REF: chartRef, CHART, DIR: dir },
    silent: true,
  });

  const base = join(dir, 'registry-pendiente.yml');
  await writeFile(base, 'platform:\n  registry: pendiente.azurecr.io\n');
  const files: string[] = [base];
  const src = githubRepo(spec.sourceRepo);
  if (!src) log.skip(`${app.env}/${app.service}: sourceRepo no es de GitHub, se omiten sus values`);
  else {
    const name = `values-${app.env}.yml`;
    const text = await fileAt(reader, src.owner, src.repo, `helm/${name}`, spec.sourceRevision);
    if (text !== null) {
      const f = join(dir, `svc-${name}`);
      await writeFile(f, text);
      files.push(f);
    }
  }
  for (const [path, name] of [
    [`envs/${app.env}/_platform.yml`, 'gitops-platform.yml'],
    [`envs/${app.env}/${app.service}/values.yml`, 'gitops-values.yml'],
  ] as const) {
    const text = await show(rev, path);
    if (text === null) continue;
    const f = join(dir, name);
    await writeFile(f, text);
    files.push(f);
  }

  const r = await getExecOutput(
    'helm',
    [
      'template',
      spec.service,
      join(dir, CHART),
      '-n',
      spec.namespace,
      ...files.flatMap((f) => ['-f', f]),
      '--set',
      `service.name=${spec.service}`,
    ],
    { silent: true, ignoreReturnCode: true },
  );
  if (r.exitCode !== 0)
    throw new Error(`helm template (${rev.slice(0, 7)}): ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
  return redactSecrets(r.stdout);
}

async function diff(a: string, b: string, work: string): Promise<string> {
  const fa = join(work, 'a.yaml');
  const fb = join(work, 'b.yaml');
  await writeFile(fa, a);
  await writeFile(fb, b);
  const r = await getExecOutput('git', ['diff', '--no-index', '--no-color', '-U3', fa, fb], {
    silent: true,
    ignoreReturnCode: true,
  });
  return r.stdout
    .split('\n')
    .filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l))
    .join('\n')
    .trim();
}

async function main(): Promise<void> {
  const pr = context.payload.pull_request;
  if (!pr) fail('gitops-diff se ejecuta en eventos pull_request');
  const base = String(pr.base.sha);
  const head = String(pr.head.sha);
  const reader = client(str('read-token', { required: true }));
  const commenter = client(str('github-token', { required: true }));
  await requireFullHistory();
  const charts = resolve(str('charts-path', { required: true }));
  await requireFullHistory(charts);

  const changed = (await out(['diff', '--name-only', `${base}...${head}`])).split('\n').filter(Boolean);
  const services = async (env: string): Promise<string[]> => {
    const names = new Set<string>();
    for (const rev of [base, head]) {
      const r = await git(['ls-tree', '-d', '--name-only', `${rev}:envs/${env}`], { allowFail: true });
      if (r.ok) for (const n of r.out.split('\n')) if (/^[a-z0-9-]+$/.test(n)) names.add(n);
    }
    return [...names];
  };
  const envs = [...new Set(changed.map((f) => /^envs\/(dev|qa|prod)\/_platform\.yml$/.exec(f)?.[1]).filter(Boolean))];
  const byEnv: Record<string, string[]> = {};
  for (const env of envs) byEnv[env!] = await services(env!);
  const apps = affected(changed, byEnv);

  const work = await mkdtemp(join(tmpdir(), 'gitops-diff-'));
  const results: Result[] = [];
  try {
    for (const app of apps) {
      core.startGroup(`${app.env}/${app.service}`);
      try {
        const [a, b] = [await render(base, app, work, reader, charts), await render(head, app, work, reader, charts)];
        const note = !a ? 'app nueva' : !b ? 'app eliminada' : undefined;
        results.push({ app, diff: await diff(a, b, work), ...(note ? { note } : {}) });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        core.error(`${app.env}/${app.service}: ${msg}`);
        results.push({ app, diff: '', note: `❌ no renderiza: ${msg.replace(/\|/g, '\\|').slice(0, 200)}` });
      } finally {
        core.endGroup();
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }

  const body = commentBody(results);
  await core.summary.addRaw(commentBody(results, 900_000)).write();
  await stickyComment(commenter, context.repo.owner, context.repo.repo, pr.number, MARKER, body);
  core.setOutput('apps', apps.map((a) => `${a.env}/${a.service}`).join(','));
  if (results.some((r) => r.note?.startsWith('❌'))) fail('Hay apps que no renderizan');
}

run(main);
