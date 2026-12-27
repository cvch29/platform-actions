import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import * as core from '@actions/core';
import { parse } from 'yaml';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { git, out } from '@platform-actions/lib/git';
import { client, splitRepo } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';
import { isPublished } from '@platform-actions/lib/releases';

const imageTag = (text: string | null) =>
  text ? ((parse(text) as { image?: { tag?: string } } | null)?.image?.tag ?? '') : '';

function lower(a: string, b: string): boolean {
  return a.localeCompare(b, 'en', { numeric: true }) < 0;
}

async function main(): Promise<void> {
  const cwd = str('gitops-path', { required: true });
  const env = choice('environment', ['dev', 'qa', 'prod'] as const);
  const svc = str('service-name', { required: true, pattern: RX.service });
  const target = str('target-version', {
    pattern: /^v\d+\.\d+\.\d+(-(rc|dev)\.\d+)?$/,
    message: 'target-version inválido',
  });
  const token = core.getInput('github-token');
  const values = `envs/${env}/${svc}/values.yaml`;
  const app = `envs/${env}/${svc}/app.yaml`;
  if (!existsSync(`${cwd}/${values}`)) fail(`No existe ${values}`);
  const current = imageTag(await readFile(`${cwd}/${values}`, 'utf8'));

  const gh = token ? client(token) : null;
  const { owner, repo } = splitRepo(workflowRepo());
  const verified = async (tag: string) => env !== 'prod' || !gh || isPublished(gh, owner, repo, tag);
  const show = async (rev: string, path: string) => {
    const r = await git(['show', `${rev}:${path}`], { cwd, allowFail: true });
    return r.ok ? r.out : null;
  };

  let found = '',
    src = '';
  const skipped: string[] = [];
  for (const c of (await out(['log', '--format=%H', '--', values], cwd)).split('\n').filter(Boolean)) {
    const t = imageTag(await show(c, values));
    if (!t || t === current) continue;
    if (target ? t !== target : !lower(t, current)) continue;
    if (!(await verified(t))) {
      if (target) fail(`${target} no tiene un Release publicado: su despliegue a prod nunca se verificó`);
      skipped.push(t);
      continue;
    }
    found = t;
    src = (parse((await show(c, app)) ?? '') as { sourceRevision?: string } | null)?.sourceRevision ?? '';
    break;
  }
  if (!found)
    fail(
      target
        ? `${target} nunca estuvo desplegada en ${env} (o es la actual): rollback no permitido`
        : `No hay una versión anterior desplegada en ${env}`,
    );
  if (skipped.length) core.notice(`Descartadas (Release sin publicar): ${skipped.join(' ')}`);
  src ||= found;
  core.setOutput('current-tag', current);
  core.setOutput('target-tag', found);
  core.setOutput('source-revision', src);
  await core.summary
    .addHeading(`Rollback ${svc}@${env}: <code>${current}</code> → <code>${found}</code> (sourceRevision ${src})`, 3)
    .write();
}

run(main);
