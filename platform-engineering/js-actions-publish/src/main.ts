import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { client, message, status, type GitHub } from '@platform-actions/lib/github';
import { choice, list, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { createRelease } from '@platform-actions/lib/releases';

import { actionsOf, nextVersion, releaseNotes, relevantSubjects } from './notes.js';

type Repo = { owner: string; repo: string };

async function commitFiles(gh: GitHub, r: Repo, base: string, files: string[], root: string): Promise<string> {
  const tree = [];
  for (const path of files) {
    const content = await readFile(join(root, path)).catch(() => null);
    if (content === null) {
      tree.push({ path, mode: '100644' as const, type: 'blob' as const, sha: null });
      continue;
    }
    const blob = await gh.rest.git.createBlob({ ...r, content: content.toString('base64'), encoding: 'base64' });
    tree.push({ path, mode: '100644' as const, type: 'blob' as const, sha: blob.data.sha });
  }
  const baseCommit = await gh.rest.git.getCommit({ ...r, commit_sha: base });
  const newTree = await gh.rest.git.createTree({ ...r, base_tree: baseCommit.data.tree.sha, tree });
  const actions = actionsOf(files);
  const commit = await gh.rest.git.createCommit({
    ...r,
    message: `build(dist): recompila ${actions.length} action(s)\n\n${actions.map((a) => `- ${a}`).join('\n')}`,
    tree: newTree.data.sha,
    parents: [base],
  });
  return commit.data.sha;
}

async function tags(gh: GitHub, r: Repo): Promise<string[]> {
  const refs = await gh.paginate(gh.rest.git.listMatchingRefs, { ...r, ref: 'tags/v', per_page: 100 });
  return refs.map((t) => t.ref.replace('refs/tags/', ''));
}

async function messagesBetween(gh: GitHub, r: Repo, from: string | null, to: string): Promise<string[]> {
  if (from) {
    const { data } = await gh.rest.repos.compareCommitsWithBasehead({
      ...r,
      basehead: `${from}...${to}`,
      per_page: 250,
    });
    return data.commits.map((c) => c.commit.message);
  }
  const { data } = await gh.rest.repos.listCommits({ ...r, sha: to, per_page: 100 });
  return data.map((c) => c.commit.message);
}

async function main(): Promise<void> {
  const branch = str('branch', { required: true, pattern: RX.branch });
  const base = str('base-sha', {
    required: true,
    pattern: RX.sha,
    message: 'base-sha debe ser un SHA de 40 caracteres',
  });
  const files = list(str('files', { pattern: /^[A-Za-z0-9._/\s-]*$/, message: 'files: rutas inválidas' }));
  const mode = choice('release', ['changed', 'always', 'never'] as const);
  const initial = str('initial-version', {
    required: true,
    pattern: RX.semver,
    message: 'initial-version debe ser X.Y.Z',
  });
  const root = str('working-directory') || '.';
  if (files.some((f) => f.includes('..') || !/\/dist\//.test(f))) fail('files: solo rutas dentro de <action>/dist/');

  const [owner = '', repo = ''] = workflowRepo().split('/');
  const r = { owner, repo };
  const gh = client(str('token', { required: true }));

  let head = base;
  if (files.length) {
    const sha = await commitFiles(gh, r, base, files, root);
    try {
      await gh.rest.git.updateRef({ ...r, ref: `heads/${branch}`, sha, force: false });
    } catch (e) {
      if (status(e) !== 422) throw e;
      log.info(
        `${branch} avanzó desde ${base.slice(0, 7)}: no se commitea dist/ ni se publica (lo hace la ejecución siguiente). ${message(e)}`,
      );
      return;
    }
    head = sha;
    core.setOutput('commit', sha);
    core.info(`dist/ commiteado en ${branch}: ${sha}`);
  } else core.info('dist/ ya estaba al día');

  if (mode === 'never' || (mode === 'changed' && !files.length)) {
    core.info(`Sin Release (release=${mode}${files.length ? '' : ', sin cambios en dist/'})`);
    return;
  }
  const all = await tags(gh, r);
  const prev = nextVersion(all, '', initial).previous;
  const messages = await messagesBetween(gh, r, prev, head);
  const { previous, next } = nextVersion(all, messages.join('\n'), initial);
  const tag = `v${next}`;
  if (all.includes(tag)) fail(`El tag ${tag} ya existe`);
  await gh.rest.git.createRef({ ...r, ref: `refs/tags/${tag}`, sha: head });
  const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
  const url = await createRelease(gh, owner, repo, {
    tag,
    prerelease: false,
    notes: releaseNotes({
      actions: actionsOf(files),
      subjects: relevantSubjects(messages),
      previous,
      compareUrl: previous ? `${server}/${owner}/${repo}/compare/${previous}...${tag}` : undefined,
    }),
  });
  core.setOutput('version', next);
  core.setOutput('release-url', url);
  await core.summary
    .addHeading(`platform-actions ${tag}`, 3)
    .addRaw(`Release: ${url}${previous ? ` (anterior: ${previous})` : ' (primera versión)'}`, true)
    .addList(actionsOf(files).map((a) => `<code>${a}</code>`))
    .write();
}

run(main);
