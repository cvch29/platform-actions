import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { footer, gitopsRepo, ok, openPr, read } from '@platform-actions/lib/gitops';
import * as f from '@platform-actions/lib/gitops-files';
import { choice, int, RX, str } from '@platform-actions/lib/inputs';

async function main(): Promise<void> {
  const r = gitopsRepo(core.getInput('token'), core.getInput('gitops-repository'), core.getInput('gitops-ref'));
  const service = str('service-name', { required: true, pattern: RX.service });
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
    `Namespace \`${namespace}\` (${env}): ${q.cpu} CPU, ${q.memory}, ${q.pods} pods.${footer(core.getInput('requester'))}`,
    { [path]: f.setQuota((await read(r, path)) ?? '', namespace, q) },
  );
}

run(main);
