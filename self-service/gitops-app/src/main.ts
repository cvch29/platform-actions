import * as core from '@actions/core';

import { fail, run, runUrl } from '@platform-actions/lib/action';
import { resetBranch, signedCommit } from '@platform-actions/lib/commits';
import { client, fileAt, orNull, splitRepo, type GitHub } from '@platform-actions/lib/github';
import { choice, int, list, RX, str } from '@platform-actions/lib/inputs';
import { createPr, findPr } from '@platform-actions/lib/pulls';

import * as f from './files.js';

interface Repo {
  gh: GitHub;
  services: GitHub;
  owner: string;
  repo: string;
  base: string;
}

function ok<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

async function head(r: Repo): Promise<string> {
  return (await r.gh.rest.git.getRef({ owner: r.owner, repo: r.repo, ref: `heads/${r.base}` })).data.object.sha;
}

async function dirs(r: Repo, path: string): Promise<string[]> {
  const data = await orNull(r.gh.rest.repos.getContent({ owner: r.owner, repo: r.repo, path, ref: r.base }));
  return Array.isArray(data) ? data.filter((x) => x.type === 'dir').map((x) => x.name) : [];
}

const read = (r: Repo, path: string) => fileAt(r.gh, r.owner, r.repo, path, r.base);

async function openPr(
  r: Repo,
  branch: string,
  title: string,
  body: string,
  additions: Record<string, string>,
): Promise<void> {
  const open = await findPr(r.gh, r.owner, r.repo, r.base, branch);
  if (open) fail(`Ya hay un PR abierto para esta solicitud: ${open}`);
  const sha = await head(r);
  await resetBranch(r.gh, r.owner, r.repo, branch, sha);
  await signedCommit(r.gh, r.owner, r.repo, { branch, expectedHead: sha, headline: title, changes: { additions } });
  const pr = await createPr(r.gh, r.owner, r.repo, { base: r.base, head: branch, title, body });
  core.setOutput('url', pr.url);
  await core.summary.addHeading(title, 3).addRaw(`PR: ${pr.url}`, true).write();
}

const footer = (): string => `\n\nSolicitado por: ${core.getInput('requester') || '—'}\nEjecución: ${runUrl()}`;

async function siblings(r: Repo, env: string): Promise<{ domain: string; chart: string }> {
  for (const d of await dirs(r, `envs/${env}`)) {
    const domain = f.ingressDomain((await read(r, `envs/${env}/${d}/values.yaml`)) ?? '');
    const chart = /^chartRevision:\s*(\S+)/m.exec((await read(r, `envs/${env}/${d}/app.yaml`)) ?? '')?.[1];
    if (domain && chart) return { domain, chart };
  }
  fail(`No hay ningún servicio en envs/${env} del que tomar el dominio de ingress y la versión del chart`);
}

async function register(r: Repo, service: string): Promise<void> {
  const namespace = str('namespace', { required: true });
  ok(() => f.checkNamespace(namespace));
  const team = str('team', { required: true, pattern: RX.team });
  const envs = list(core.getInput('environments')) as f.Env[];
  if (!envs.length || envs.some((e) => !['dev', 'qa', 'prod'].includes(e))) fail('environments: dev, qa, prod');

  const additions: Record<string, string> = {};
  for (const env of envs) {
    const dir = `envs/${env}/${service}`;
    if ((await read(r, `${dir}/app.yaml`)) !== null) {
      core.notice(`${service} ya está registrado en ${env}`);
      continue;
    }
    const { domain, chart } = await siblings(r, env);
    additions[`${dir}/app.yaml`] = f.appYaml({
      service,
      namespace,
      team,
      sourceRepo: `https://github.com/${r.owner}/${service}.git`,
      sourceRevision: 'main',
      chartRevision: chart,
    });
    additions[`${dir}/values.yaml`] = f.serviceValues(env, service, team, domain);
  }
  if (!Object.keys(additions).length) fail(`${service} ya está registrado en ${envs.join(', ')}`);
  const nsPath = 'argocd/files/namespaces.yaml';
  const current = await read(r, nsPath);
  if (current === null) fail(`No existe ${nsPath} en ${r.owner}/${r.repo}`);
  const next = f.addNamespace(current, namespace);
  if (next) additions[nsPath] = next;

  await openPr(
    r,
    `selfservice/register-${service}`,
    `feat(gitops): registrar ${service}`,
    `Alta de \`${service}\` en ${envs.join(', ')} (namespace \`${namespace}\`${next ? ', nuevo en el AppProject' : ''}).\n\n` +
      'Hasta el primer despliegue de cada ambiente, la Application queda sin imagen válida: es esperado.' +
      footer(),
    additions,
  );
}

async function quota(r: Repo, service: string): Promise<void> {
  const env = choice('environment', ['dev', 'qa', 'prod'] as const);
  const app = await read(r, `envs/${env}/${service}/app.yaml`);
  const namespace = /^namespace:\s*(\S+)/m.exec(app ?? '')?.[1];
  if (!namespace) fail(`${service} no está registrado en ${env}`);
  ok(() => f.checkNamespace(namespace));
  const q: f.Quota = { cpu: core.getInput('cpu'), memory: core.getInput('memory'), pods: int('pods', 1, 500) };
  ok(() => f.checkQuota(q, { cpu: 64, memoryGi: 256, pods: 200 }));
  const path = `tools/namespace-quotas/values-${env}.yaml`;
  await openPr(
    r,
    `selfservice/quota-${env}-${namespace}`,
    `feat(gitops): cuota de ${namespace} en ${env}`,
    `Namespace \`${namespace}\` (${env}): ${q.cpu} CPU, ${q.memory}, ${q.pods} pods.${footer()}`,
    { [path]: f.setQuota((await read(r, path)) ?? '', namespace, q) },
  );
}

async function previewCreate(r: Repo, service: string): Promise<void> {
  const prNumber = int('pull-request', 1, 999_999);
  const tag = str('image-tag', {
    required: true,
    pattern: /^v\d+\.\d+\.\d+-(dev|rc)\.\d+$/,
    message: 'image-tag debe ser vX.Y.Z-dev.N o -rc.N',
  });
  const name = ok(() => f.previewName(service, prNumber));
  const pr = await orNull(r.services.rest.pulls.get({ owner: r.owner, repo: service, pull_number: prNumber }));
  if (!pr || pr.state !== 'open') fail(`El PR #${prNumber} de ${service} no existe o está cerrado`);
  if (pr.head.repo?.full_name !== `${r.owner}/${service}`) fail('No se despliegan ramas de forks');
  const dev = await read(r, `envs/dev/${service}/app.yaml`);
  if (dev === null) fail(`${service} no está registrado en dev (usar gitops-service-register)`);
  const get = (k: string): string =>
    new RegExp(`^${k}:\\s*(\\S+)`, 'm').exec(dev)?.[1] ?? fail(`envs/dev/${service}/app.yaml sin ${k}`);
  const domain =
    f.ingressDomain((await read(r, `envs/dev/${service}/values.yaml`)) ?? '') ??
    fail('dev sin platform.ingress.domain');
  const dir = `envs/preview/${name}`;
  await signedCommit(r.gh, r.owner, r.repo, {
    branch: r.base,
    expectedHead: await head(r),
    headline: `preview: ${name} ${tag}`,
    body: `Solicitado por ${core.getInput('requester') || '—'}`,
    changes: {
      additions: {
        [`${dir}/app.yaml`]: f.appYaml({
          service: name,
          baseService: service,
          namespace: get('namespace'),
          team: get('team'),
          sourceRepo: get('sourceRepo'),
          sourceRevision: pr.head.sha,
          chartRevision: get('chartRevision'),
        }),
        [`${dir}/values.yaml`]: f.previewValues(name, service, tag, domain),
      },
    },
  });
  const url = `https://${name}.${domain}`;
  core.setOutput('url', url);
  await core.summary
    .addHeading(`Preview ${name}`, 3)
    .addRaw(`${url} (imagen ${tag}). Se elimina al cerrar el PR.`, true)
    .write();
}

async function previewDelete(r: Repo, names: string[], why: string): Promise<void> {
  if (!names.length) {
    core.info('Nada que eliminar');
    return;
  }
  await signedCommit(r.gh, r.owner, r.repo, {
    branch: r.base,
    expectedHead: await head(r),
    headline: `preview: eliminar ${names.length > 1 ? `${names.length} ambientes` : names[0]}`,
    body: why,
    changes: { deletions: names.flatMap((n) => [`envs/preview/${n}/app.yaml`, `envs/preview/${n}/values.yaml`]) },
  });
  await core.summary.addHeading('Ambientes efímeros eliminados', 3).addList(names).write();
}

async function previewCleanup(r: Repo): Promise<void> {
  const ttl = int('ttl-days', 1, 60) * 86_400_000;
  const gone: string[] = [];
  for (const d of await dirs(r, 'envs/preview')) {
    const p = f.previewOf(d);
    if (!p) continue;
    const pr = await orNull(r.services.rest.pulls.get({ owner: r.owner, repo: p.service, pull_number: p.pr }));
    const last = await r.gh.rest.repos.listCommits({
      owner: r.owner,
      repo: r.repo,
      path: `envs/preview/${d}`,
      per_page: 1,
    });
    const date = last.data[0]?.commit.committer?.date;
    const expired = !!date && Date.now() - new Date(date).getTime() > ttl;
    if (!pr || pr.state !== 'open' || expired) gone.push(d);
  }
  await previewDelete(r, gone, 'PR cerrado o ambiente vencido');
}

async function main(): Promise<void> {
  const operation = choice('operation', [
    'register',
    'quota',
    'preview-create',
    'preview-destroy',
    'preview-cleanup',
  ] as const);
  const r: Repo = {
    gh: client(str('token', { required: true })),
    services: client(core.getInput('read-token') || str('token', { required: true })),
    ...splitRepo(str('gitops-repository', { required: true, pattern: RX.repoFull })),
    base: str('gitops-ref', { required: true, pattern: RX.branch }),
  };
  if (operation === 'preview-cleanup') return previewCleanup(r);
  const service = str('service-name', { required: true, pattern: RX.service });
  if (operation === 'quota') return quota(r, service);
  if (operation === 'register') return register(r, service);
  if (operation === 'preview-create') return previewCreate(r, service);
  const name = ok(() => f.previewName(service, int('pull-request', 1, 999_999)));
  if (!(await dirs(r, 'envs/preview')).includes(name)) fail(`No existe el ambiente ${name}`);
  await previewDelete(r, [name], `Solicitado por ${core.getInput('requester') || '—'}`);
}

run(main);
