import * as core from '@actions/core';

import { fail, runUrl } from './action.js';
import { resetBranch, signedCommit } from './commits.js';
import { client, fileAt, orNull, splitRepo, type GitHub } from './github.js';
import { RX } from './inputs.js';
import { createPr, findPr } from './pulls.js';

export interface GitopsRepo {
  gh: GitHub;
  owner: string;
  repo: string;
  base: string;
}

export function gitopsRepo(token: string, repository: string, ref: string): GitopsRepo {
  if (!token) fail('token es obligatorio');
  if (!RX.repoFull.test(repository)) fail('gitops-repository debe ser owner/nombre');
  if (!RX.branch.test(ref)) fail('gitops-ref inválido');
  return { gh: client(token), ...splitRepo(repository), base: ref };
}

export function ok<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

export async function head(r: GitopsRepo): Promise<string> {
  return (await r.gh.rest.git.getRef({ owner: r.owner, repo: r.repo, ref: `heads/${r.base}` })).data.object.sha;
}

export async function dirs(r: GitopsRepo, path: string): Promise<string[]> {
  const data = await orNull(r.gh.rest.repos.getContent({ owner: r.owner, repo: r.repo, path, ref: r.base }));
  return Array.isArray(data) ? data.filter((x) => x.type === 'dir').map((x) => x.name) : [];
}

export const read = (r: GitopsRepo, path: string) => fileAt(r.gh, r.owner, r.repo, path, r.base);

export const footer = (requester: string): string => `\n\nSolicitado por: ${requester || '—'}\nEjecución: ${runUrl()}`;

export async function openPr(
  r: GitopsRepo,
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
