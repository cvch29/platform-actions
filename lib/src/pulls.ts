import * as core from '@actions/core';

import { message, status, type GitHub } from './github.js';
import { log } from './log.js';

export async function findPr(
  gh: GitHub,
  owner: string,
  repo: string,
  base: string,
  head: string,
  includeMerged = false,
): Promise<string | null> {
  const { data } = await gh.rest.pulls.list({
    owner,
    repo,
    base,
    head: `${owner}:${head}`,
    state: includeMerged ? 'all' : 'open',
    per_page: 100,
  });
  return data.find((p) => p.state === 'open' || p.merged_at)?.html_url ?? null;
}

export async function createPr(
  gh: GitHub,
  owner: string,
  repo: string,
  o: { base: string; head: string; title: string; body: string; draft?: boolean },
): Promise<{ url: string; number: number; nodeId: string }> {
  const { data } = await gh.rest.pulls.create({ owner, repo, ...o, draft: o.draft ?? false });
  return { url: data.html_url, number: data.number, nodeId: data.node_id };
}

export async function enableAutoMerge(
  gh: GitHub,
  owner: string,
  repo: string,
  number: number,
  url: string,
): Promise<void> {
  try {
    const { data } = await gh.rest.pulls.get({ owner, repo, pull_number: number });
    await gh.graphql(
      'mutation($id: ID!) { enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: SQUASH}) { clientMutationId } }',
      { id: data.node_id },
    );
  } catch (e) {
    core.notice(`Auto-merge no disponible (${message(e)}): fusionar ${url} tras la revisión`);
  }
}

export async function comment(gh: GitHub, owner: string, repo: string, number: number, body: string): Promise<void> {
  try {
    await gh.rest.issues.createComment({ owner, repo, issue_number: number, body });
  } catch (e) {
    log.warn(`No se pudo comentar en #${number}: ${message(e)}`);
  }
}

export async function ensureLabel(
  gh: GitHub,
  owner: string,
  repo: string,
  name: string,
  color: string,
  description: string,
): Promise<void> {
  try {
    await gh.rest.issues.createLabel({ owner, repo, name, color, description });
  } catch (e) {
    if (status(e) !== 422) throw e;
    await gh.rest.issues.updateLabel({ owner, repo, name, color, description });
  }
}

export async function stickyComment(
  gh: GitHub,
  owner: string,
  repo: string,
  number: number,
  marker: string,
  body: string,
): Promise<void> {
  const text = `${marker}\n${body}`;
  const comments = await gh.paginate(gh.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 });
  const prev = comments.find((c) => c.body?.startsWith(marker));
  if (prev) await gh.rest.issues.updateComment({ owner, repo, comment_id: prev.id, body: text });
  else await gh.rest.issues.createComment({ owner, repo, issue_number: number, body: text });
}
