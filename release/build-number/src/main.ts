import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { destinations, lastReserved, MAX_BUILD, nextBuild, olderThan } from '@platform-actions/lib/build-number';
import { client, message, splitRepo, status, type GitHub } from '@platform-actions/lib/github';
import { bool, str } from '@platform-actions/lib/inputs';

const ATTEMPTS = 10;

async function buildRefs(gh: GitHub, owner: string, repo: string): Promise<string[]> {
  return (await gh.paginate(gh.rest.git.listMatchingRefs, { owner, repo, ref: 'tags/build/', per_page: 100 })).map(
    (r) => r.ref,
  );
}

async function prune(gh: GitHub, owner: string, repo: string, build: number): Promise<number[]> {
  const deleted: number[] = [];
  let refs: string[];
  try {
    refs = await buildRefs(gh, owner, repo);
  } catch (e) {
    core.warning(`No se pudieron listar los build/N para limpiar: ${message(e)}`);
    return deleted;
  }
  for (const n of olderThan(refs, build)) {
    try {
      await gh.rest.git.deleteRef({ owner, repo, ref: `tags/build/${n}` });
      deleted.push(n);
    } catch (e) {
      const s = status(e);
      if (s !== 404 && s !== 422) core.warning(`No se pudo borrar build/${n}: ${message(e)}`);
    }
  }
  return deleted;
}

async function main(): Promise<void> {
  const reserve = bool('reserve');
  const workflow = str('workflow');
  const stack = str('stack');
  const gh = client(str('github-token', { required: true }));
  const { owner, repo } = splitRepo(workflowRepo());
  const sha = process.env.GITHUB_SHA ?? fail('Falta GITHUB_SHA');

  const refs = await buildRefs(gh, owner, repo);
  const last = lastReserved(refs);
  let build = nextBuild(refs);
  const first = build;

  if (reserve) {
    for (let i = 0; ; i++) {
      if (build > MAX_BUILD) fail(`build-number ${build} supera el máximo de versionCode (${MAX_BUILD})`);
      try {
        await gh.rest.git.createRef({ owner, repo, ref: `refs/tags/build/${build}`, sha });
        break;
      } catch (e) {
        if (status(e) !== 422 || i + 1 >= ATTEMPTS) fail(`No se pudo reservar build/${build}: ${message(e)}`);
        build++;
      }
    }
  }
  const deleted = reserve ? await prune(gh, owner, repo, build) : [];
  if (!reserve && build > MAX_BUILD) fail(`build-number ${build} supera el máximo de versionCode (${MAX_BUILD})`);

  core.setOutput('build-number', String(build));
  const origin = last ? `último tag build/${last} + 1` : 'primer build: el repo no tiene tags build/N';
  const dest = destinations(workflow, stack);
  const rows: [string, string][] = [
    ['Build number', `<b>${build}</b>`],
    ['Estado', reserve ? `Reservado: tag <code>build/${build}</code>` : 'Sin reservar (no sube a Play ni TestFlight)'],
    ['Cálculo', first === build ? origin : `${origin} = ${first}; ocupado por otra ejecución, se usó ${build}`],
    ['Último tag build/N', last ? String(last) : '—'],
    [
      'Tags anteriores borrados',
      reserve ? (deleted.length ? deleted.map((n) => `build/${n}`).join(', ') : 'ninguno') : '— (sin reservar)',
    ],
    ['Pipeline', [workflow, stack].filter(Boolean).join(' · ') || '—'],
    ['Destino', dest.length ? dest.join('<br>') : '—'],
    ['Commit', `<code>${sha.slice(0, 7)}</code>`],
  ];
  await core.summary
    .addHeading('Build number', 3)
    .addTable([
      [
        { data: 'Dato', header: true },
        { data: 'Valor', header: true },
      ],
      ...rows,
    ])
    .addRaw(
      'Se usa como versionCode (Android) y CFBundleVersion (iOS). Lo consumen solo los builds que suben a Play o TestFlight; el siguiente será el último tag build/N + 1. Al reservar se borran los build/N anteriores: en el repo queda solo el último.',
      true,
    )
    .write();
}

run(main);
