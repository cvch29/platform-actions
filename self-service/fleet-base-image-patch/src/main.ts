import * as core from '@actions/core';

import { fail, run, today } from '@platform-actions/lib/action';
import { insertEmptySection } from '@platform-actions/lib/changelog';
import { branchExists, commitToNewBranch, tagExists } from '@platform-actions/lib/commits';
import { addReviewer, teamId } from '@platform-actions/lib/environments';
import { client, fileAt, message, orNull, tolerant, type GitHub } from '@platform-actions/lib/github';
import { bool, int, list, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { isPublished, latestPublished } from '@platform-actions/lib/releases';
import { nextPatch } from '@platform-actions/lib/semver';

import { pinDigest } from './dockerfile.js';

async function selectRepos(gh: GitHub, org: string, dominio: string, stack: string): Promise<string[]> {
  const q = [dominio && `props.dominio:${dominio}`, stack && `props.stack:${stack}`].filter(Boolean).join(' ');
  const byProps = await tolerant(
    gh
      .paginate('GET /orgs/{org}/properties/values', { org, repository_query: q, per_page: 100 })
      .then((r) => (r as { repository_name: string }[]).map((x) => x.repository_name)),
    [] as string[],
  );
  if (byProps.length) return byProps;
  const s = [`org:${org}`, 'archived:false', dominio && `topic:dominio-${dominio}`, stack && `topic:stack-${stack}`]
    .filter(Boolean)
    .join(' ');
  return (await gh.paginate(gh.rest.search.repos, { q: s, per_page: 100 })).map((r) => r.name);
}

async function activeBranches(
  gh: GitHub,
  org: string,
  repo: string,
  prefix: 'release/' | 'hotfix/',
): Promise<string[]> {
  const { data } = await gh.rest.git.listMatchingRefs({ owner: org, repo, ref: `heads/${prefix}` });
  return data.map((r) => r.ref.replace('refs/heads/', ''));
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const image = str('image', {
    required: true,
    pattern: /^[a-z0-9.-]+(:[0-9]+)?(\/[a-z0-9._-]+)+$/,
    message: 'image inválida (registro/ruta, sin tag ni digest)',
  });
  const digest = str('digest', {
    required: true,
    pattern: /^sha256:[0-9a-f]{64}$/,
    message: 'digest debe ser sha256:<64 hex>',
  });
  const reason = str('reason', {
    required: true,
    pattern: /^[A-Za-z0-9 ._:/#()-]{3,120}$/,
    message: 'reason: 3-120 caracteres (letras, números, espacios y . _ : / # ( ) -)',
  });
  const dominio = str('dominio', { pattern: /^[a-z0-9-]{1,30}$/, message: 'dominio/stack inválidos' });
  const stack = str('stack', { pattern: /^[a-z0-9-]{1,30}$/, message: 'dominio/stack inválidos' });
  const explicit = list(
    str('repositories', { pattern: /^[A-Za-z0-9_.,\s-]*$/, message: 'repositories/exclude inválidos' }),
  );
  const exclude = list(str('exclude', { pattern: /^[A-Za-z0-9_.,\s-]*$/, message: 'repositories/exclude inválidos' }));
  const df = str('dockerfile', {
    required: true,
    pattern: /^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/,
    message: 'dockerfile inválido',
  });
  const limit = int('limit', 1, 100);
  const dry = bool('dry-run');
  const platform = str('platform-reviewers-team', { pattern: RX.team });
  if (!explicit.length && !dominio && !stack)
    fail('Indica repositories o al menos un selector (dominio / stack): no se recorre toda la organización a ciegas');
  const gh = client(str('token', { required: true }));
  const platformId = platform && !dry ? await teamId(gh, org, platform) : null;

  const selected = [...new Set(explicit.length ? explicit : await selectRepos(gh, org, dominio, stack))]
    .filter((r) => !exclude.includes(r))
    .sort();
  if (!selected.length) fail('Ningún repositorio coincide con la selección');
  core.info(`Repos seleccionados: ${selected.length}`);

  const patched: string[] = [],
    pending: string[] = [],
    manual: string[] = [];
  const table: string[][] = [];
  const row = (r: string, last: string, state: string, detail: string) =>
    table.push([`<code>${r}</code>`, last || '—', state, detail]);
  const toManual = (r: string, last: string, detail: string, state = 'manual') => {
    row(r, last, state, detail);
    manual.push(r);
  };

  for (const r of selected) {
    if (!RX.repoName.test(r)) continue;
    const info = await tolerant(orNull(gh.rest.repos.get({ owner: org, repo: r })), null);
    if (!info) {
      toManual(r, '', 'no existe o la App no tiene acceso');
      continue;
    }
    if (info.archived) {
      row(r, '', 'omitido', 'archivado');
      continue;
    }
    const last = await latestPublished(gh, org, r);
    if (!last) {
      row(r, '', 'omitido', 'sin versión publicada (nada en prod que parchar)');
      continue;
    }

    const dockerfile = await fileAt(gh, org, r, df, last);
    if (!dockerfile) {
      row(r, last, 'omitido', `sin ${df}`);
      continue;
    }
    const result = pinDigest(dockerfile, image, digest);
    if (result.status === 'not-used') {
      row(r, last, 'omitido', `no usa ${image}`);
      continue;
    }
    if (result.status === 'already') {
      row(r, last, '✅ parchado', 'la versión en prod ya usa el digest');
      continue;
    }

    let inflight = '';
    for (const b of [
      ...(await activeBranches(gh, org, r, 'release/')),
      ...(await activeBranches(gh, org, r, 'hotfix/')),
    ]) {
      const x = /^(?:release|hotfix)\/v?(\d+\.\d+\.\d+)$/.exec(b)?.[1];
      if (!x || (await isPublished(gh, org, r, `v${x}`))) continue;
      if ((await fileAt(gh, org, r, df, b))?.includes(`@${digest}`)) {
        inflight = b;
        break;
      }
    }
    if (inflight) {
      row(r, last, '⏳ en curso', `<code>${inflight}</code> (rc → qa → prod)`);
      continue;
    }

    const branching = (await repoOwnership(gh, org, r)).branching;
    if (branching !== 'tbd' && branching !== 'gitflow') {
      toManual(r, last, 'sin estrategia de ramas (regularizar con github-repo-adopt)');
      continue;
    }
    const v = nextPatch(last);
    const br = branching === 'tbd' ? `release/${v}` : `hotfix/${v}`;
    if ((await branchExists(gh, org, r, br)) || (await tagExists(gh, org, r, `v${v}`))) {
      toManual(
        r,
        last,
        `ya existe <code>${br}</code> o <code>v${v}</code> (otro hotfix en curso: agrega el digest ahí)`,
      );
      continue;
    }
    let note =
      branching === 'gitflow' && (await activeBranches(gh, org, r, 'release/')).length
        ? ' · hay una release/* activa: comparte el turno de qa'
        : '';
    if (dry) {
      row(r, last, '🔜 por parchar', `<code>${br}</code> (${branching})${note}`);
      pending.push(r);
      continue;
    }
    if (patched.length >= limit) {
      row(r, last, '🔜 siguiente ola', `<code>${br}</code> (${branching})`);
      pending.push(r);
      continue;
    }

    if (platformId)
      for (const e of ['release-approval', 'prod-approval'])
        if (!(await tolerant(addReviewer(gh, org, r, e, platformId), false)))
          note += ` · ⚠️ sin ${platform} en <code>${e}</code> (lo aprueba solo el equipo)`;

    const changelog = await fileAt(gh, org, r, 'CHANGELOG.md', last);
    if (!changelog || !/^## \[\d+\.\d+\.\d+\]/m.test(changelog)) {
      toManual(r, last, `CHANGELOG.md sin versiones en ${last}`);
      continue;
    }
    const entry = `- Imagen base \`${image}\` actualizada a \`${digest}\` (${reason}). Parche de flota (platform-selfservice).`;
    try {
      const base = (await gh.rest.repos.getCommit({ owner: org, repo: r, ref: last })).data.sha;
      await commitToNewBranch(gh, org, r, {
        base,
        work: `fleet/base-image-${v}`,
        target: br,
        headline: `fix(security): imagen base ${image}@${digest.slice(0, 19)}… (${reason})`,
        changes: {
          additions: {
            [df]: result.text,
            'CHANGELOG.md': insertEmptySection(changelog, v, today(), ['### Security', entry]),
          },
        },
      });
    } catch (e) {
      toManual(r, last, `no se pudo crear el commit: ${message(e)}`, '❌ error');
      continue;
    }
    row(r, last, '🚀 parchado', `<code>${br}</code> → v${v}-rc.1 en qa${note}`);
    patched.push(`${r}:${br}`);
  }

  core.setOutput('patched', patched.join(','));
  core.setOutput('pending', pending.join(','));
  core.setOutput('manual', manual.join(','));
  await core.summary
    .addHeading(
      `Parche de flota · <code>${image}@${digest.slice(0, 19)}…</code> · ${dry ? 'dry-run' : `aplicado (ola de hasta ${limit})`}`,
      3,
    )
    .addRaw(
      `Motivo: ${reason} · repos seleccionados: ${selected.length} · parchados en esta ejecución: ${patched.length} · pendientes: ${pending.length} · revisión manual: ${manual.length}`,
      true,
    )
    .addTable([['Repositorio', 'En prod', 'Estado', 'Detalle'].map((data) => ({ data, header: true })), ...table])
    .addRaw('Siguiente ola: re-ejecutar con el mismo image/digest; los repos parchados o en curso no se repiten.', true)
    .write();
}

run(main);
