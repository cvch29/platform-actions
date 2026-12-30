import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { dirs, footer, gitopsRepo, ok, openPr, read, type GitopsRepo } from '@platform-actions/lib/gitops';
import * as f from '@platform-actions/lib/gitops-files';
import { list, RX, str } from '@platform-actions/lib/inputs';

async function envDefaults(r: GitopsRepo, env: string): Promise<{ chart: string }> {
  const platform = await read(r, `envs/${env}/_platform.yml`);
  if (platform === null)
    fail(`Falta envs/${env}/_platform.yml (valores de plataforma del ambiente) en ${r.owner}/${r.repo}`);
  if (!f.ingressDomain(platform)) fail(`envs/${env}/_platform.yml sin platform.ingress.domain`);
  for (const d of await dirs(r, `envs/${env}`)) {
    const chart = /^chartRevision:\s*(\S+)/m.exec((await read(r, `envs/${env}/${d}/app.yml`)) ?? '')?.[1];
    if (chart) return { chart };
  }
  fail(`No hay ningún servicio en envs/${env} del que tomar la versión del chart (chartRevision)`);
}

async function main(): Promise<void> {
  const r = gitopsRepo(core.getInput('token'), core.getInput('gitops-repository'), core.getInput('gitops-ref'));
  const service = str('service-name', { required: true, pattern: RX.service });
  const namespace = str('namespace', { required: true });
  ok(() => f.checkNamespace(namespace));
  const team = str('team', { required: true, pattern: RX.team });
  const envs = list(core.getInput('environments')) as f.Env[];
  if (!envs.length || envs.some((e) => !['dev', 'qa', 'prod'].includes(e))) fail('environments: dev, qa, prod');

  const additions: Record<string, string> = {};
  for (const env of envs) {
    const dir = `envs/${env}/${service}`;
    if ((await read(r, `${dir}/app.yml`)) !== null) {
      core.notice(`${service} ya está registrado en ${env}`);
      continue;
    }
    const { chart } = await envDefaults(r, env);
    additions[`${dir}/app.yml`] = f.appYaml({
      service,
      namespace,
      team,
      sourceRepo: `https://github.com/${r.owner}/${service}.git`,
      sourceRevision: 'main',
      chartRevision: chart,
      deployer: 'pending',
    });
    additions[`${dir}/values.yml`] = f.serviceValues(env, service, team);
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
      'Cada ambiente queda con `deployer: pending`: el ApplicationSet no crea la Application hasta que el pipeline haga el primer despliegue, que quita la marca y fija la imagen real.' +
      footer(core.getInput('requester')),
    additions,
  );
}

run(main);
