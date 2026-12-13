import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { notesFor } from '@platform-actions/lib/changelog';
import { client, fileAt, message, orNull, splitRepo } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { createRelease, downloadAssets, findRelease } from '@platform-actions/lib/releases';

const files = async (dir: string) =>
  (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(dir, f.name));

async function verifySums(dir: string): Promise<void> {
  for (const f of await files(dir)) {
    if (!/(^|\/)(SHA256SUMS[^/]*|[^/]+\.sha256)$/.test(f)) continue;
    for (const line of (await readFile(f, 'utf8')).split('\n')) {
      const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
      if (!m) continue;
      const got = createHash('sha256')
        .update(await readFile(join(dir, m[2]!)))
        .digest('hex');
      if (got !== m[1]) fail(`sha256 no coincide: ${m[2]}`);
    }
  }
}

async function main(): Promise<void> {
  const tag = str('tag', { required: true });
  const rc = str('source-rc-tag');
  const assetsDir = str('assets-dir');
  const copyRc = bool('copy-rc-assets');
  const pre = bool('prerelease');
  const changelog = str('changelog', { required: true, pattern: RX.branch, message: 'changelog inválido' });
  const { owner, repo } = splitRepo(workflowRepo());
  const gh = client(str('github-token', { required: true }));

  const isRc = RX.rcTag.test(tag);
  let target: string;
  if (isRc) target = process.env.GITHUB_SHA!;
  else if (RX.finalTag.test(tag)) {
    if (!new RegExp(`^${tag.replace(/\./g, '\\.')}-rc\\.\\d+$`).test(rc)) fail(`source-rc-tag debe ser ${tag}-rc.N`);
    const c = await orNull(gh.rest.repos.getCommit({ owner, repo, ref: `tags/${rc}` }));
    if (!c) fail(`No existe el tag ${rc}`);
    target = c.sha;
  } else fail('tag inválido');

  const current = async () => (await orNull(gh.rest.repos.getCommit({ owner, repo, ref: `tags/${tag}` })))?.sha ?? null;
  let cur = await current();
  const retried = cur !== null;
  if (!cur) {
    try {
      await gh.rest.git.createRef({ owner, repo, ref: `refs/tags/${tag}`, sha: target });
    } catch (e) {
      cur = await current();
      if (!cur) fail(`No se pudo crear ${tag}: ${message(e)}`);
    }
  }
  if (cur && cur !== target)
    fail(`${tag} ya existe sobre ${cur} y no sobre ${target}: los tags de versión son inmutables`);
  core.setOutput('commit-sha', target);
  if (retried) core.notice(`${tag} ya existía sobre ${target} (reintento)`);
  await core.summary.addRaw(`Tag ${tag} sobre ${target}`, true).write();

  if (isRc && !assetsDir) return;
  if (await findRelease(gh, owner, repo, tag)) return core.notice(`El Release ${tag} ya existe`);

  if (isRc) {
    await createRelease(gh, owner, repo, {
      tag,
      notes: `Release candidate ${tag}`,
      prerelease: true,
      files: await files(assetsDir),
    });
    return;
  }

  const assets = assetsDir ? await files(assetsDir) : [];
  if (copyRc) {
    const rcRelease = await findRelease(gh, owner, repo, rc);
    if (!rcRelease) fail(`No existe el Release de ${rc}`);
    const dir = join(process.env.RUNNER_TEMP ?? '/tmp', 'rc-assets');
    const copied = await downloadAssets(gh, owner, repo, rcRelease, dir);
    await verifySums(dir);
    assets.push(...copied);
    await core.summary.addRaw(`Assets copiados de ${rc}: ${copied.length} archivos (sha256 verificado)`, true).write();
  }
  const text = (await fileAt(gh, owner, repo, changelog, target)) ?? '';
  const notes = notesFor(text, tag.slice(1)) || `Release ${tag}`;
  try {
    await createRelease(gh, owner, repo, { tag, notes, prerelease: pre, files: assets });
  } catch (e) {
    if (!(await findRelease(gh, owner, repo, tag))) throw e;
    core.notice(`El Release ${tag} lo creó otro job en paralelo`);
  }
  if (pre)
    await core.summary
      .addRaw(`Release ${tag} creado como **pre-release**: se publica tras verificar prod`, true)
      .write();
}

run(main);
