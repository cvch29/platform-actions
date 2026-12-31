import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { git, isAncestor, out, requireFullHistory, revParse } from '@platform-actions/lib/git';
import { client, splitRepo } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { findRelease } from '@platform-actions/lib/releases';

async function main(): Promise<void> {
  const tag = str('release-tag', {
    required: true,
    pattern: RX.finalTag,
    message: 'release-tag debe ser vX.Y.Z (tag creado por el sign-off de QA)',
  });
  const branch = str('require-merged-to', { pattern: RX.branch });
  const appSlug = str('app-slug', { pattern: /^[a-z0-9][a-z0-9-]{0,62}$/ });
  const { owner, repo } = splitRepo(workflowRepo());

  await requireFullHistory();
  const sha = await revParse(`refs/tags/${tag}`);
  if (!sha) fail(`No existe el tag ${tag}: QA aún no certificó la versión (sign-off del pipeline de release)`);

  const gh = client(str('github-token', { required: true }));
  const rel = await findRelease(gh, owner, repo, tag);
  if (!rel) fail(`${tag} no tiene GitHub Release: el tag no lo creó el sign-off de QA`);
  if (!rel.draft && !rel.prerelease)
    fail(
      `${tag} ya está liberada en prod. Para volver a una versión anterior usa rollback; para cambios, una nueva versión`,
    );
  const author = rel.author?.login ?? '';
  if (appSlug) {
    if (author !== `${appSlug}[bot]`)
      fail(
        `El Release ${tag} lo creó '${author}', no la App de plataforma (${appSlug}[bot]): solo se despliegan versiones certificadas por el pipeline`,
      );
  } else core.warning(`Sin app-slug: no se verificó el autor del Release ${tag} (${author})`);

  const rcs = (await out(['tag', '-l', `${tag}-rc.*`]))
    .split('\n')
    .filter((t) => RX.rcTag.test(t))
    .sort((a, b) => +b.split('.').pop()! - +a.split('.').pop()!);
  let rc = '';
  for (const t of rcs)
    if ((await revParse(`refs/tags/${t}`)) === sha) {
      rc = t;
      break;
    }
  if (!rc) fail(`Ningún rc de ${tag} apunta al commit del tag final (${sha})`);

  if (branch) {
    if (!(await git(['rev-parse', '-q', '--verify', `refs/remotes/origin/${branch}`], { allowFail: true })).ok)
      fail(`No existe la rama ${branch} en el checkout`);
    if (!(await isAncestor(sha, `origin/${branch}`)))
      fail(
        `El commit de ${tag} no está en ${branch}: completa el PR (merge commit, sin squash) antes de desplegar a prod`,
      );
  }
  core.setOutput('version', tag.slice(1));
  core.setOutput('final-tag', tag);
  core.setOutput('rc-tag', rc);
  core.setOutput('sha', sha);
  log.ok(
    `${tag} lista para prod: certificada desde ${rc} · commit ${sha.slice(0, 7)}${branch ? ` · en ${branch}` : ''}`,
  );
  await core.summary
    .addHeading('Release readiness ✔', 3)
    .addList([
      `versión certificada: <code>${tag}</code> (${sha}), Release en pre-release de <code>${author}</code>`,
      `rc de origen: <code>${rc}</code>`,
      ...(branch ? [`integrado en <code>${branch}</code>`] : []),
    ])
    .write();
}

run(main);
