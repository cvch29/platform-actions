import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { signedCommit } from '@platform-actions/lib/commits';
import { client, orNull, type GitHub } from '@platform-actions/lib/github';
import { dirs, gitopsRepo, head, ok, read, type GitopsRepo } from '@platform-actions/lib/gitops';
import * as f from '@platform-actions/lib/gitops-files';
import { choice, int, RX, str } from '@platform-actions/lib/inputs';

async function create(r: GitopsRepo, services: GitHub, service: string): Promise<void> {
  const prNumber = int('pull-request', 1, 999_999);
  const tag = str('image-tag', {
    required: true,
    pattern: /^v\d+\.\d+\.\d+-(dev|rc)\.\d+$/,
    message: 'image-tag debe ser vX.Y.Z-dev.N o -rc.N',
  });
  const name = ok(() => f.previewName(service, prNumber));
  const pr = await orNull(services.rest.pulls.get({ owner: r.owner, repo: service, pull_number: prNumber }));
  if (!pr || pr.state !== 'open') fail(`El PR #${prNumber} de ${service} no existe o está cerrado`);
  if (pr.head.repo?.full_name !== `${r.owner}/${service}`) fail('No se despliegan ramas de forks');
  const dev = await read(r, `envs/dev/${service}/app.yml`);
  if (dev === null) fail(`${service} no está registrado en dev (usar gitops-service-register)`);
  const get = (k: string): string =>
    new RegExp(`^${k}:\\s*(\\S+)`, 'm').exec(dev)?.[1] ?? fail(`envs/dev/${service}/app.yml sin ${k}`);
  const devValues = (await read(r, `envs/dev/${service}/values.yml`)) ?? '';
  const domain =
    f.ingressDomain(devValues) ??
    fail(`envs/dev/${service}/values.yml sin platform.ingress.domain: el preview necesita el dominio del servicio`);
  const registry =
    f.registryOf(devValues) ??
    fail(`envs/dev/${service}/values.yml sin platform.registry: despliega el servicio en dev al menos una vez`);
  const dir = `envs/preview/${name}`;
  await signedCommit(r.gh, r.owner, r.repo, {
    branch: r.base,
    expectedHead: await head(r),
    headline: `preview: ${name} ${tag}`,
    body: `Solicitado por ${core.getInput('requester') || '—'}`,
    changes: {
      additions: {
        [`${dir}/app.yml`]: f.appYaml({
          service: name,
          baseService: service,
          namespace: get('namespace'),
          team: get('team'),
          sourceRepo: get('sourceRepo'),
          sourceRevision: pr.head.sha,
          chartRevision: get('chartRevision'),
        }),
        [`${dir}/values.yml`]: f.previewValues(name, service, tag, domain, registry),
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

async function remove(r: GitopsRepo, names: string[], why: string): Promise<void> {
  if (!names.length) {
    core.info('Nada que eliminar');
    return;
  }
  await signedCommit(r.gh, r.owner, r.repo, {
    branch: r.base,
    expectedHead: await head(r),
    headline: `preview: eliminar ${names.length > 1 ? `${names.length} ambientes` : names[0]}`,
    body: why,
    changes: { deletions: names.flatMap((n) => [`envs/preview/${n}/app.yml`, `envs/preview/${n}/values.yml`]) },
  });
  await core.summary.addHeading('Ambientes efímeros eliminados', 3).addList(names).write();
}

async function cleanup(r: GitopsRepo, services: GitHub): Promise<void> {
  const ttl = int('ttl-days', 1, 60) * 86_400_000;
  const gone: string[] = [];
  for (const d of await dirs(r, 'envs/preview')) {
    const p = f.previewOf(d);
    if (!p) continue;
    const pr = await orNull(services.rest.pulls.get({ owner: r.owner, repo: p.service, pull_number: p.pr }));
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
  await remove(r, gone, 'PR cerrado o ambiente vencido');
}

async function main(): Promise<void> {
  const operation = choice('operation', ['create', 'destroy', 'cleanup'] as const);
  const r = gitopsRepo(core.getInput('token'), core.getInput('gitops-repository'), core.getInput('gitops-ref'));
  const services = client(core.getInput('read-token') || str('token', { required: true }));
  if (operation === 'cleanup') return cleanup(r, services);
  const service = str('service-name', { required: true, pattern: RX.service });
  if (operation === 'create') return create(r, services, service);
  const name = ok(() => f.previewName(service, int('pull-request', 1, 999_999)));
  if (!(await dirs(r, 'envs/preview')).includes(name)) fail(`No existe el ambiente ${name}`);
  await remove(r, [name], `Solicitado por ${core.getInput('requester') || '—'}`);
}

run(main);
