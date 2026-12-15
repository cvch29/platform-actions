import { lstat, readFile, writeFile } from 'node:fs/promises';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { addedEntries, addFixed } from '@platform-actions/lib/changelog';
import { resetBranch, signedCommit, tagExists } from '@platform-actions/lib/commits';
import { git, isAncestor, out, requireFullHistory, revParse } from '@platform-actions/lib/git';
import { client, message, splitRepo } from '@platform-actions/lib/github';
import { bool, choice, RX, str } from '@platform-actions/lib/inputs';
import { comment, createPr, enableAutoMerge, findPr } from '@platform-actions/lib/pulls';
import { compare } from '@platform-actions/lib/semver';

const LABEL = /^cherry-pick(\/v?(\d+\.\d+\.\d+))?$/;
const FIX = /^fix(\([a-z0-9-]+\))?: /;
const code = (xs: string[]) => xs.map((x) => `- \`${x}\``).join('\n');

async function main(): Promise<void> {
  const full =
    str('repository', { pattern: RX.repoFull, message: 'repository debe ser owner/nombre' }) || workflowRepo();
  let prNumber = str('pr-number', { pattern: /^\d+$/, message: 'pr-number inválido' });
  const commitSha = str('commit-sha', { pattern: RX.sha, message: 'commit-sha inválido' });
  const onlyLabeled = bool('only-labeled');
  const onConflict = choice('on-conflict', ['draft-pr', 'fail'] as const);
  const onClean = choice('on-clean', ['push', 'pr'] as const);
  const target = str('target-branch', {
    pattern: /^release\/v?\d+\.\d+\.\d+$/,
    message: 'target-branch debe ser release/X.Y.Z o release/vX.Y.Z',
  });
  const main = str('main-branch', { required: true, pattern: RX.branch });
  const autoMerge = bool('auto-merge');
  if (!prNumber && !commitSha) fail('Indica pr-number o commit-sha');
  const { owner, repo } = splitRepo(full);
  const gh = client(str('github-token', { required: true }));
  await requireFullHistory();
  const nothing = (msg: string) => {
    core.notice(msg);
    core.setOutput('pr-urls', '');
    core.setOutput('commits', '');
  };

  if (!prNumber) {
    const { data } = await gh.rest.repos.listPullRequestsAssociatedWithCommit({ owner, repo, commit_sha: commitSha });
    const pr = data.find((p) => p.merged_at && p.merge_commit_sha === commitSha);
    if (!pr) return nothing(`${commitSha.slice(0, 7)} no viene de un PR fusionado: nada que hacer`);
    prNumber = String(pr.number);
  }
  const n = +prNumber;
  const { data: pr } = await gh.rest.pulls.get({ owner, repo, pull_number: n });
  const labels = pr.labels.map((l) => l.name);
  if (onlyLabeled && !target && !labels.some((l) => LABEL.test(l)))
    return nothing(`#${n} sin label cherry-pick: nada que hacer`);
  if (!pr.merged) return nothing(`#${n} no está fusionado: nada que hacer`);
  if (pr.base.ref !== main) fail(`#${n} se fusionó en ${pr.base.ref}, no en ${main}`);
  const sha = pr.merge_commit_sha ?? '';
  if (!RX.sha.test(sha)) fail('merge_commit_sha inválido');
  if (!(await isAncestor(sha, `origin/${main}`))) fail(`${sha} no está en origin/${main} (checkout desactualizado)`);
  if (!FIX.test(pr.title)) {
    await comment(
      gh,
      owner,
      repo,
      n,
      `🍒 Cherry-pick no realizado: a \`release/*\` solo entran fixes (título \`fix: ...\`) y este PR es \`${pr.title.split(':')[0]}\`.`,
    );
    fail('Solo se hace cherry-pick de PRs fix: ...');
  }
  const parents = (await out(['rev-list', '--parents', '-n1', sha])).split(' ').length - 1;
  if (parents > 2) fail(`${sha} es un merge de más de dos padres`);
  const mainline = parents === 2 ? ['-m', '1'] : [];
  const changed = (await out(['diff', '--name-only', `${sha}^1`, sha])).split('\n').filter(Boolean);
  const changelogDiff = changed.includes('CHANGELOG.md');
  const entries = changelogDiff ? addedEntries(await out(['diff', `${sha}^1`, sha, '--', 'CHANGELOG.md'])) : [];
  if (!changed.some((f) => f !== 'CHANGELOG.md') && !entries.length) {
    await comment(
      gh,
      owner,
      repo,
      n,
      '🍒 Cherry-pick no realizado: el PR no cambia código y no agrega entradas `- ...` al CHANGELOG; no hay nada que llevar a `release/*`.',
    );
    return nothing(`#${n} sin cambios que llevar`);
  }

  const remoteReleases = (await out(['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/release/']))
    .split('\n')
    .filter((b) => /^release\/v?\d+\.\d+\.\d+$/.test(b));
  const branchOf = (v: string) => remoteReleases.find((b) => b.replace(/^release\/v?/, '') === v) ?? `release/${v}`;
  let targets: string[] = [];
  if (target) targets = [target];
  else {
    targets = labels.flatMap((l) => {
      const m = LABEL.exec(l);
      return m?.[2] ? [branchOf(m[2])] : [];
    });
    if (!targets.length && labels.includes('cherry-pick')) {
      for (const b of remoteReleases.sort((a, b2) =>
        compare(a.replace(/^release\//, ''), b2.replace(/^release\//, '')),
      )) {
        const v = `v${b.replace(/^release\/v?/, '')}`;
        if (await tagExists(gh, owner, repo, v)) {
          core.notice(`${b}: ${v} ya está certificada o publicada, no admite más rc`);
          continue;
        }
        targets.push(b);
      }
    }
  }
  targets = [...new Set(targets)];
  if (!targets.length) {
    await comment(
      gh,
      owner,
      repo,
      n,
      '🍒 Cherry-pick no realizado: no hay una rama `release/X.Y.Z` activa (o usa el label `cherry-pick/X.Y.Z`).',
    );
    return nothing('Sin ramas release/* destino');
  }

  const urls: string[] = [];
  const pushed: string[] = [];
  let failed = false;
  const clean = async () => {
    await git(['reset', '-q', '--hard'], { allowFail: true });
    await git(['cherry-pick', '--quit'], { allowFail: true });
  };

  for (const dst of targets) {
    const x = dst.replace(/^release\/v?/, '');
    const work = `hotfix/${x}-pr-${n}`;
    if (!(await revParse(`refs/remotes/origin/${dst}`))) {
      core.error(`No existe ${dst}`);
      failed = true;
      continue;
    }
    const existing = await findPr(gh, owner, repo, dst, work, true);
    if (existing) {
      core.notice(`${dst}: ya existe ${existing}`);
      urls.push(existing);
      continue;
    }
    if (
      (await out(['log', '--format=%B', `origin/${main}..origin/${dst}`])).includes(`cherry picked from commit ${sha}`)
    ) {
      core.notice(`${dst} ya contiene el cherry-pick de ${sha}`);
      continue;
    }

    await git(['checkout', '-q', '--detach', `origin/${dst}`]);
    let conflicted: string[] = [];
    if (!(await git(['cherry-pick', '--no-commit', ...mainline, sha], { allowFail: true })).ok) {
      const conflicts = (await out(['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
      const other = conflicts.filter((f) => f !== 'CHANGELOG.md');
      let representable = other.length > 0 && onConflict === 'draft-pr';
      for (const f of other) {
        const text = await readFile(f, 'utf8').catch(() => '');
        if (!/^<<<<<<< /m.test(text)) representable = false;
      }
      if (representable) {
        await git(['add', '--', ...other]);
        conflicted = other;
        core.warning(`${dst}: conflictos en ${other.join(' ')}: PR en borrador para resolverlos`);
      } else if (other.length) {
        await clean();
        await comment(
          gh,
          owner,
          repo,
          n,
          `🍒 Cherry-pick a \`${dst}\` con **conflictos** en:\n\n\`\`\`\n${conflicts.join('\n')}\n\`\`\`\n\nResolverlo a mano:\n\n\`\`\`bash\ngit switch -c ${work} origin/${dst}\ngit cherry-pick -x ${mainline.join(' ')} ${sha}\n# resolver, git cherry-pick --continue, push y PR a ${dst} con el mismo título\n\`\`\``,
        );
        core.error(`${dst}: conflictos en ${conflicts.join(' ')}`);
        failed = true;
        continue;
      }
    }
    if (changelogDiff) {
      await git(['checkout', '-q', 'HEAD', '--', 'CHANGELOG.md']);
      if (entries.length) {
        const updated = addFixed(await readFile('CHANGELOG.md', 'utf8'), x, entries);
        if (updated === null) core.warning(`CHANGELOG de ${dst} sin sección [${x}]: entrada no agregada`);
        else await writeFile('CHANGELOG.md', updated);
      }
      await git(['add', 'CHANGELOG.md']);
    }
    if ((await git(['diff', '--cached', '--quiet'], { allowFail: true })).ok) {
      core.notice(`${dst} ya contiene los cambios de ${sha}`);
      await clean();
      continue;
    }
    const staged = (await out(['diff', '--cached', '--name-status', '--no-renames']))
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [st, ...p] = l.split('\t');
        return { st: st!, path: p.join('\t') };
      });
    const modes = (await out(['ls-files', '-s', '--', ...staged.filter((s) => s.st !== 'D').map((s) => s.path)]))
      .split('\n')
      .filter(Boolean);
    const summary = await out(['diff', '--cached', '--summary']);
    if (modes.some((l) => !l.startsWith('100644 ')) || summary.includes('mode change')) {
      await clean();
      await comment(
        gh,
        owner,
        repo,
        n,
        `🍒 Cherry-pick a \`${dst}\` no automatizable (cambia permisos, symlinks o submódulos): hazlo a mano con \`git cherry-pick -x ${sha}\`.`,
      );
      core.error(`${dst}: cambios de modo/symlink/submódulo`);
      failed = true;
      continue;
    }

    const additions: Record<string, Buffer> = {};
    for (const s of staged)
      if (s.st !== 'D' && (await lstat(s.path)).isFile()) additions[s.path] = await readFile(s.path);
    const baseSha = (await revParse(`refs/remotes/origin/${dst}`))!;
    const commit = {
      expectedHead: baseSha,
      headline: pr.title,
      body: `(cherry picked from commit ${sha})\n\nPR original: #${n}${conflicted.length ? `\n\nCONFLICTOS sin resolver en: ${conflicted.join(' ')}` : ''}`,
      changes: { additions, deletions: staged.filter((s) => s.st === 'D').map((s) => s.path) },
    };
    if (!conflicted.length && onClean === 'push') {
      try {
        const oid = await signedCommit(gh, owner, repo, { ...commit, branch: dst });
        await clean();
        pushed.push(`${dst}@${oid}`);
        await comment(
          gh,
          owner,
          repo,
          n,
          `🍒 Cherry-pick a \`${dst}\` sin conflictos: commit firmado \`${oid.slice(0, 7)}\` agregado directo a la rama. El push genera el siguiente rc.`,
        );
        await core.summary.addRaw(`- \`${dst}\` ← #${n}: commit \`${oid.slice(0, 7)}\` (directo)`, true).write();
        continue;
      } catch (e) {
        core.notice(`${dst}: push directo rechazado (${message(e)}): se abre un PR`);
      }
    }
    await resetBranch(gh, owner, repo, work, baseSha);
    const oid = await signedCommit(gh, owner, repo, { ...commit, branch: work });
    await clean();

    const warning = conflicted.length
      ? `> [!WARNING]\n> **Conflictos sin resolver** (marcas \`<<<<<<<\` / \`>>>>>>>\`) en:\n${conflicted.map((f) => `> - \`${f}\``).join('\n')}\n>\n> Resolver en esta rama con un commit firmado y marcar el PR como *Ready for review*.\n\n`
      : '';
    const created = await createPr(gh, owner, repo, {
      base: dst,
      head: work,
      title: pr.title,
      draft: conflicted.length > 0,
      body: `> 🍒 Cherry-pick automático de #${n} hacia \`${dst}\` (cherry picked from commit ${sha})\n\n${warning}${pr.body ?? ''}`,
    });
    urls.push(created.url);
    if (conflicted.length) {
      await comment(
        gh,
        owner,
        repo,
        n,
        `🍒 @${pr.user.login} el cherry-pick a \`${dst}\` tiene **conflictos**: ${created.url} (borrador).\n\nArchivos:\n${code(conflicted)}\n\n\`\`\`bash\ngit fetch origin && git switch ${work}\n# resolver las marcas <<<<<<< / >>>>>>>\ngit commit -S -am "fix: resolver conflictos del cherry-pick a ${dst}" && git push\n\`\`\`\nLuego marcar el PR como *Ready for review*.`,
      );
      await core.summary.addRaw(`- \`${dst}\` ← #${n}: ${created.url} (borrador, conflictos)`, true).write();
      continue;
    }
    if (autoMerge) await enableAutoMerge(gh, owner, repo, created.number, created.url);
    await comment(
      gh,
      owner,
      repo,
      n,
      `🍒 Cherry-pick a \`${dst}\`: ${created.url} (commit firmado \`${oid.slice(0, 7)}\`). Al fusionarse genera el siguiente rc.`,
    );
    await core.summary.addRaw(`- \`${dst}\` ← #${n}: ${created.url}`, true).write();
  }
  core.setOutput('pr-urls', urls.join(' '));
  core.setOutput('commits', pushed.join(' '));
  if (failed) fail('Uno o más cherry-picks no se pudieron hacer (ver los errores anteriores)');
}

run(main);
