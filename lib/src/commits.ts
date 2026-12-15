import { exists, orNull, type GitHub } from './github.js';

export interface FileChanges {
  additions?: Record<string, string | Buffer>;
  deletions?: string[];
}

export async function resetBranch(gh: GitHub, owner: string, repo: string, branch: string, sha: string): Promise<void> {
  if (await exists(gh.rest.git.getRef({ owner, repo, ref: `heads/${branch}` }))) {
    await gh.rest.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha, force: true });
  } else {
    await gh.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha });
  }
}

export async function createBranch(
  gh: GitHub,
  owner: string,
  repo: string,
  branch: string,
  sha: string,
): Promise<void> {
  await gh.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha });
}

export async function deleteBranch(gh: GitHub, owner: string, repo: string, branch: string): Promise<void> {
  await gh.rest.git.deleteRef({ owner, repo, ref: `heads/${branch}` }).catch(() => undefined);
}

export async function branchExists(gh: GitHub, owner: string, repo: string, branch: string): Promise<boolean> {
  return exists(gh.rest.git.getRef({ owner, repo, ref: `heads/${branch}` }));
}

export async function tagExists(gh: GitHub, owner: string, repo: string, tag: string): Promise<boolean> {
  return exists(gh.rest.git.getRef({ owner, repo, ref: `tags/${tag}` }));
}

export async function tagCommit(gh: GitHub, owner: string, repo: string, tag: string): Promise<string | null> {
  const ref = await orNull(gh.rest.git.getRef({ owner, repo, ref: `tags/${tag}` }));
  if (!ref) return null;
  let { type, sha } = ref.object;
  while (type === 'tag') ({ type, sha } = (await gh.rest.git.getTag({ owner, repo, tag_sha: sha })).data.object);
  return type === 'commit' ? sha : null;
}

export async function signedCommit(
  gh: GitHub,
  owner: string,
  repo: string,
  o: { branch: string; expectedHead: string; headline: string; body?: string; changes: FileChanges },
): Promise<string> {
  const additions = Object.entries(o.changes.additions ?? {}).map(([path, c]) => ({
    path,
    contents: (typeof c === 'string' ? Buffer.from(c) : c).toString('base64'),
  }));
  const deletions = (o.changes.deletions ?? []).map((path) => ({ path }));
  const res = await gh.graphql<{ createCommitOnBranch: { commit: { oid: string } } }>(
    'mutation($i: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $i) { commit { oid } } }',
    {
      i: {
        branch: { repositoryNameWithOwner: `${owner}/${repo}`, branchName: o.branch },
        expectedHeadOid: o.expectedHead,
        message: { headline: o.headline, ...(o.body ? { body: o.body } : {}) },
        fileChanges: { additions, deletions },
      },
    },
  );
  return res.createCommitOnBranch.commit.oid;
}

export async function commitToNewBranch(
  gh: GitHub,
  owner: string,
  repo: string,
  o: { base: string; work: string; target: string; headline: string; changes: FileChanges; keepWork?: boolean },
): Promise<string> {
  await resetBranch(gh, owner, repo, o.work, o.base);
  let oid: string;
  try {
    oid = await signedCommit(gh, owner, repo, {
      branch: o.work,
      expectedHead: o.base,
      headline: o.headline,
      changes: o.changes,
    });
  } catch (e) {
    await deleteBranch(gh, owner, repo, o.work);
    throw e;
  }
  await createBranch(gh, owner, repo, o.target, oid);
  if (!o.keepWork) await deleteBranch(gh, owner, repo, o.work);
  return oid;
}
