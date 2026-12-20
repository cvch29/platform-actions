import * as core from '@actions/core';

import { fail, run, runUrl, today, workflowRepo } from '@platform-actions/lib/action';
import { cutUnreleased, insertEmptySection, topVersion, unreleasedHasEntries } from '@platform-actions/lib/changelog';
import { branchExists, commitToNewBranch, createBranch, tagExists } from '@platform-actions/lib/commits';
import { git, out, requireFullHistory, revParse } from '@platform-actions/lib/git';
import { client, splitRepo } from '@platform-actions/lib/github';
import { bool, choice, RX, str } from '@platform-actions/lib/inputs';
import { createPr, enableAutoMerge, findPr } from '@platform-actions/lib/pulls';
import { isPublished, latestPublished } from '@platform-actions/lib/releases';
import { bump, compare, nextPatch, parse } from '@platform-actions/lib/semver';

async function main(): Promise<void> {
  const full =
    str('repository', { pattern: RX.repoFull, message: 'repository debe ser owner/nombre' }) || workflowRepo();
  const type = choice('type', ['release', 'hotfix'] as const);
  const inputVersion = str('version', { pattern: RX.semver, message: 'version debe ser X.Y.Z (sin v)' });
  const fromTag = str('from-tag', { pattern: RX.finalTag, message: 'from-tag debe ser vX.Y.Z' });
  const main = str('main-branch', { required: true, pattern: RX.branch });
  const develop = str('develop-branch', { required: true, pattern: RX.branch });
  const branching = choice('branching-strategy', ['tbd', 'gitflow'] as const);
  const autoMerge = bool('auto-merge');
  const { owner, repo } = splitRepo(full);
  const gh = client(str('github-token', { required: true }));
  await requireFullHistory();

  const integ = branching === 'gitflow' ? develop : main;
  const prefix = branching === 'gitflow' && type === 'hotfix' ? 'hotfix' : 'release';
  const last = await latestPublished(gh, owner, repo);
  const changelogAt = async (sha: string) => {
    const r = await git(['show', `${sha}:CHANGELOG.md`], { allowFail: true });
    return r.ok ? r.out : null;
  };

  let baseSha: string, v: string, from: string;
  if (type === 'hotfix') {
    from = fromTag || last || fail('No hay ninguna versión publicada que corregir');
    if (!(await isPublished(gh, owner, repo, from)))
      fail(`${from} no está publicada: un hotfix parte de una versión en producción`);
    baseSha = (await revParse(`refs/tags/${from}`)) ?? fail(`No existe el tag ${from} en el checkout`);
    const [ma, mi, pa] = parse(from)!;
    v = inputVersion || nextPatch(from);
    if (!v.startsWith(`${ma}.${mi}.`) || compare(v, from) <= 0)
      fail(`Un hotfix de ${from} debe ser ${ma}.${mi}.Z con Z > ${pa} (recibido ${v})`);
  } else {
    from = integ;
    baseSha = (await revParse(`refs/remotes/origin/${integ}`)) ?? fail(`No existe origin/${integ} en el checkout`);
    if (inputVersion) v = inputVersion;
    else if (!last)
      v =
        topVersion((await changelogAt(baseSha)) ?? '') ??
        fail('Primera versión: indica version (no hay versiones publicadas ni en el CHANGELOG)');
    else {
      if (!(await revParse(`refs/tags/${last}`))) fail(`No existe el tag ${last} en el checkout`);
      const log = await out(['log', '--format=%s%n%b', `${last}..${baseSha}`]);
      if (!log.trim()) fail(`${integ} no tiene cambios desde ${last}`);
      v = bump(last, log);
    }
    if (last && compare(v, last) <= 0) fail(`${v} no es mayor que la última publicada (${last})`);
  }

  const branch = `${prefix}/${v}`;
  for (const b of [`release/${v}`, `release/v${v}`, `hotfix/${v}`, `hotfix/v${v}`])
    if (await branchExists(gh, owner, repo, b)) fail(`Ya existe la rama ${b}`);
  if (await tagExists(gh, owner, repo, `v${v}`)) fail(`Ya existe el tag v${v}: las versiones son inmutables`);

  const changelog = (await changelogAt(baseSha)) ?? fail(`No hay CHANGELOG.md en ${baseSha}`);
  let next: string | null;
  if (type === 'hotfix') next = insertEmptySection(changelog, v, today());
  else if (topVersion(changelog) === v) {
    next = null;
    core.notice(`El CHANGELOG ya tiene [${v}] como primera versión: solo se crea la rama`);
  } else {
    if (!changelog.includes('## [Unreleased]')) fail('CHANGELOG sin sección ## [Unreleased]');
    if (!unreleasedHasEntries(changelog)) fail(`[Unreleased] está vacío: nada que liberar en ${v}`);
    next = cutUnreleased(changelog, v, today());
  }

  const work = type === 'release' ? `chore/release-${v}` : `release-cut/${v}`;
  let oid = baseSha;
  if (next !== null) {
    oid = await commitToNewBranch(gh, owner, repo, {
      base: baseSha,
      work,
      target: branch,
      headline: `chore(release): version ${v}`,
      changes: { additions: { 'CHANGELOG.md': next } },
      keepWork: type === 'release',
    });
  } else await createBranch(gh, owner, repo, branch, baseSha);
  core.notice(`Creada ${branch} en ${oid.slice(0, 7)} (desde ${from})`);

  let prUrl = '';
  if (next !== null && type === 'release') {
    prUrl = (await findPr(gh, owner, repo, integ, work)) ?? '';
    if (!prUrl) {
      const pr = await createPr(gh, owner, repo, {
        base: integ,
        head: work,
        title: `chore(release): version ${v}`,
        body: `## Descripción\nCorte de la versión ${v}: mueve \`[Unreleased]\` a \`## [${v}]\` en el CHANGELOG.\nLa rama \`${branch}\` ya se creó desde este commit y está en estabilización (rc → qa → prod).\n\n## Tipo de cambio\n- [x] chore (release)\n\n## Evidencia\n- Run: ${runUrl()}\n`,
      });
      prUrl = pr.url;
      if (autoMerge) await enableAutoMerge(gh, owner, repo, pr.number, pr.url);
    }
  }

  const others: string[] = [];
  for (const p of ['release/', 'hotfix/']) {
    const { data } = await gh.rest.git.listMatchingRefs({ owner, repo, ref: `heads/${p}` });
    for (const { ref } of data) {
      const b = ref.replace('refs/heads/', '');
      const m = /^(?:release|hotfix)\/v?(\d+\.\d+\.\d+)$/.exec(b);
      if (b !== branch && m && !(await isPublished(gh, owner, repo, `v${m[1]}`))) others.push(b);
    }
  }
  if (others.length)
    core.warning(
      branching === 'tbd'
        ? `Otras ramas release activas: ${others.join(' ')}. Usa cherry-pick/X.Y.Z para elegir destino`
        : `Otras ramas activas: ${others.join(' ')}. Comparten el environment qa: coordina el turno`,
    );

  const lines = [
    `Tipo: ${type} (${branching}) · desde <code>${from}</code> (<code>${baseSha.slice(0, 7)}</code>)`,
    `Rama: <code>${branch}</code> (<code>${oid.slice(0, 7)}</code>) → workflow-release.yml genera v${v}-rc.1`,
    ...(prUrl ? [`CHANGELOG en ${integ}: ${prUrl}`] : []),
    ...(type === 'hotfix'
      ? [
          branching === 'tbd'
            ? `Fixes: PR <code>fix: ...</code> a ${main} con el label <code>cherry-pick/${v}</code>`
            : `Fixes: PR <code>fix/*</code> → <code>${branch}</code> (al publicar, prod hace backmerge a ${develop})`,
        ]
      : []),
  ];
  await core.summary.addHeading(`Release cut · ${v}`, 3).addList(lines).write();
  core.setOutput('version', v);
  core.setOutput('branch', branch);
  core.setOutput('pr-url', prUrl);
}

run(main);
