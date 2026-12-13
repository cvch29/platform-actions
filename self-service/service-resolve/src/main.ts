import * as core from '@actions/core';
import { parse } from 'yaml';

import { fail, run } from '@platform-actions/lib/action';
import { client, fileAt, splitRepo } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';

async function main(): Promise<void> {
  const gitops = str('gitops-repository', { required: true, pattern: RX.repoFull });
  const ref = str('gitops-ref', { required: true, pattern: /^[A-Za-z0-9._/-]{1,100}$/ });
  const env = choice('environment', ['dev', 'qa', 'prod'] as const);
  const svc = str('service-name', { required: true, pattern: RX.service });
  const { owner, repo } = splitRepo(gitops);
  const gh = client(str('token', { required: true }));

  const text = await fileAt(gh, owner, repo, `envs/${env}/${svc}/app.yaml`, ref);
  if (text === null) fail(`${svc} no está registrado en ${gitops}/envs/${env} (¿es un microservicio AKS?)`);
  const app = (parse(text) ?? {}) as { namespace?: string; service?: string };
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(app.namespace ?? '')) fail('namespace inválido en app.yaml');
  if (app.service !== svc) fail(`app.yaml declara service=${app.service}, se esperaba ${svc}`);
  core.setOutput('namespace', app.namespace);
  core.setOutput('workload', app.service);
  core.info(`${svc} en ${env}: namespace ${app.namespace}`);
}

run(main);
