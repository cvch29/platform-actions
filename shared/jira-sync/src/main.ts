import * as core from '@actions/core';

import { fail, run, today, workflowRepo } from '@platform-actions/lib/action';
import { client, type GitHub } from '@platform-actions/lib/github';
import { baseUrl, HttpError, request } from '@platform-actions/lib/http';
import { bool, list, RX, str } from '@platform-actions/lib/inputs';
import { latestPublished } from '@platform-actions/lib/releases';

import { commentBody, extractKeys, invalidReason, projectOf, targetOf, type IssueState } from './issues.js';

interface Jira {
  api: string;
  version: 2 | 3;
  browse: string;
  headers: Record<string, string>;
}

const jiraReq = <T>(j: Jira, path: string, o: Parameters<typeof request>[1] = {}) =>
  request<T>(`${j.api}${path}`, { ...o, headers: { ...j.headers, ...o.headers } });

async function commitText(gh: GitHub, from: string, to: string): Promise<string> {
  const [owner = '', repo = ''] = workflowRepo().split('/');
  const { data } = await gh.rest.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${from}...${to}`,
    per_page: 250,
  });
  return data.commits.map((c) => c.commit.message).join('\n');
}

async function ensureVersion(j: Jira, project: string, name: string, cache: Map<string, string>): Promise<string> {
  const cached = cache.get(project);
  if (cached) return cached;
  const versions = await jiraReq<{ id: string; name: string }[]>(j, `/project/${encodeURIComponent(project)}/versions`);
  let id = versions.find((v) => v.name === name)?.id;
  if (!id) {
    const p = await jiraReq<{ id: string }>(j, `/project/${encodeURIComponent(project)}`);
    id = (await jiraReq<{ id: string }>(j, '/version', { method: 'POST', body: { name, projectId: Number(p.id) } })).id;
    core.info(`Versión ${name} creada en ${project}`);
  }
  cache.set(project, id);
  return id;
}

async function transition(j: Jira, key: string, name: string): Promise<string> {
  const { transitions } = await jiraReq<{ transitions: { id: string; name: string; to?: { name?: string } }[] }>(
    j,
    `/issue/${key}/transitions`,
  );
  const t = transitions.find(
    (x) => x.name.toLowerCase() === name.toLowerCase() || x.to?.name?.toLowerCase() === name.toLowerCase(),
  );
  if (!t) return `sin transición "${name}" disponible`;
  await jiraReq(j, `/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: t.id } } });
  return `→ ${t.to?.name ?? t.name}`;
}

async function issueState(j: Jira, key: string): Promise<IssueState | undefined> {
  try {
    return (await jiraReq<{ fields: IssueState }>(j, `/issue/${key}?fields=summary,status,issuetype,parent`)).fields;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return undefined;
    throw e;
  }
}

const errMsg = (e: unknown) =>
  e instanceof HttpError ? `HTTP ${e.status}` : e instanceof Error ? e.message : String(e);

async function main(): Promise<void> {
  const url = baseUrl(str('base-url', { required: true }), 'base-url');
  const email = str('user-email', { pattern: /^[^\s@]+@[^\s@]+$/, message: 'user-email inválido' });
  const token = str('api-token', { required: true });
  const version: 2 | 3 = email ? 3 : 2;
  const j: Jira = {
    api: `${url}/rest/api/${version}`,
    version,
    browse: `${url}/browse`,
    headers: {
      authorization: email ? `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` : `Bearer ${token}`,
    },
  };
  const projects = list(
    str('projects', {
      pattern: /^[A-Z0-9,\s]*$/,
      message: 'projects: claves de proyecto en mayúsculas separadas por coma',
    }),
  );
  const fixVersion = str('fix-version', { pattern: /^[A-Za-z0-9 ._+-]{1,100}$/, message: 'fix-version inválida' });
  const releaseVersion = bool('release-version');
  const transitionName = str('transition', { pattern: /^[\p{L}\p{N} ._-]{1,60}$/u, message: 'transition inválida' });
  const comment = core.getInput('comment');
  const failOnError = bool('fail-on-error');
  const validate = bool('validate');

  let text = `${core.getInput('issues')}\n${core.getInput('text')}`;
  let from = str('from-ref', { pattern: RX.branch });
  const to = str('to-ref', { pattern: RX.branch });
  if (from && to) {
    const gh = client(str('github-token', { required: true }));
    if (from === 'latest-release') {
      const [owner = '', repo = ''] = workflowRepo().split('/');
      from = (await latestPublished(gh, owner, repo)) ?? '';
      if (!from) core.notice('Sin Release publicado previo: solo se usan issues y text');
      else core.info(`Commits desde ${from} hasta ${to}`);
    }
    if (from) text += `\n${await commitText(gh, from, to)}`;
  }
  const keys = extractKeys(text, projects);
  core.setOutput('issues', keys.join(','));
  if (!keys.length) {
    core.notice('No se encontraron tickets de Jira en el cambio');
    return;
  }

  const versionIds = new Map<string, string>();
  const rows: string[][] = [];
  const invalid: string[] = [];
  const act = Boolean(comment || fixVersion || transitionName);
  const link = (k: string) => `<a href="${j.browse}/${k}">${k}</a>`;
  const targets = new Map<string, string[]>();
  let errors = 0;
  for (const key of keys) {
    let state: IssueState | undefined;
    if (validate || act) {
      try {
        state = await issueState(j, key);
      } catch (e) {
        errors++;
        core.warning(`Jira ${key}: ${errMsg(e)}`);
        rows.push([link(key), `❌ ${errMsg(e)}`]);
        continue;
      }
    }
    if (validate) {
      const reason = invalidReason(state);
      if (reason) {
        invalid.push(`${key} ${reason}`);
        rows.push([link(key), `❌ ${reason}`]);
        continue;
      }
      if (!act) rows.push([link(key), `✅ ${state?.status?.name ?? ''} · ${state?.summary ?? ''}`]);
    }
    if (!validate && !act) rows.push([link(key), 'sin cambios']);
    const target = targetOf(key, state);
    targets.set(target, [...(targets.get(target) ?? []), key]);
  }

  for (const [target, sources] of act ? targets : []) {
    const label =
      sources.length === 1 && sources[0] === target
        ? link(target)
        : `${sources.map(link).join(', ')} → ${link(target)}`;
    const done: string[] = [];
    try {
      if (comment) {
        await jiraReq(j, `/issue/${target}/comment`, { method: 'POST', body: commentBody(comment, version) });
        done.push('comentario');
      }
      if (fixVersion) {
        await ensureVersion(j, projectOf(target), fixVersion, versionIds);
        await jiraReq(j, `/issue/${target}`, {
          method: 'PUT',
          body: { update: { fixVersions: [{ add: { name: fixVersion } }] } },
        });
        done.push(`fixVersion ${fixVersion}`);
      }
      if (transitionName) done.push(await transition(j, target, transitionName));
      rows.push([label, `✅ ${done.join(' · ')}`]);
    } catch (e) {
      errors++;
      core.warning(`Jira ${target}: ${errMsg(e)}`);
      rows.push([label, `❌ ${[...done, errMsg(e)].join(' · ')}`]);
    }
  }

  if (fixVersion && releaseVersion)
    for (const id of versionIds.values())
      await jiraReq(j, `/version/${id}`, { method: 'PUT', body: { released: true, releaseDate: today() } }).catch(
        (e: unknown) => {
          errors++;
          core.warning(`No se pudo liberar la versión ${fixVersion}: ${errMsg(e)}`);
        },
      );

  await core.summary
    .addHeading(`Jira · ${keys.length} ticket(s)${fixVersion ? ` · ${fixVersion}` : ''}`, 3)
    .addTable([['Ticket', 'Resultado'].map((data) => ({ data, header: true })), ...rows])
    .write();
  if (invalid.length) fail(`Ticket(s) de Jira no válidos: ${invalid.join('; ')}`);
  if (errors && failOnError) fail(`${errors} error(es) al actualizar Jira`);
}

run(main);
