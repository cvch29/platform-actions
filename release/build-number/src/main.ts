import { readFile } from 'node:fs/promises';

import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { changelogBase, destinations, lastReserved, MAX_BUILD, nextBuild } from '@platform-actions/lib/build-number';
import { client, message, splitRepo, status } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';

const ATTEMPTS = 10;

async function main(): Promise<void> {
  const reserve = bool('reserve');
  const workflow = str('workflow');
  const stack = str('stack');
  const changelog = str('changelog', { required: true, pattern: RX.branch, message: 'changelog inválido' });
  const gh = client(str('github-token', { required: true }));
  const { owner, repo } = splitRepo(workflowRepo());
  const sha = process.env.GITHUB_SHA ?? fail('Falta GITHUB_SHA');

  let text = '';
  try {
    text = await readFile(changelog, 'utf8');
  } catch {
    core.notice(`No existe ${changelog}: sin base versionCode`);
  }
  const base = changelogBase(text);
  const refs = (
    await gh.paginate(gh.rest.git.listMatchingRefs, { owner, repo, ref: 'tags/build/', per_page: 100 })
  ).map((r) => r.ref);
  const last = lastReserved(refs);
  let build = nextBuild(refs, base);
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
  } else if (build > MAX_BUILD) fail(`build-number ${build} supera el máximo de versionCode (${MAX_BUILD})`);

  core.setOutput('build-number', String(build));
  const origin = last >= base ? `último tag build/${last} + 1` : `base del CHANGELOG ${base} + 1`;
  const dest = destinations(workflow, stack);
  const rows: [string, string][] = [
    ['Build number', `<b>${build}</b>`],
    ['Estado', reserve ? `Reservado: tag <code>build/${build}</code>` : 'Sin reservar (no sube a Play ni TestFlight)'],
    ['Cálculo', first === build ? origin : `${origin} = ${first}; ocupado por otra ejecución, se usó ${build}`],
    ['Último tag build/N', last ? String(last) : '—'],
    [`Base CHANGELOG (${changelog})`, base ? `## [${base}] versionCode` : '—'],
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
      'Se usa como versionCode (Android) y CFBundleVersion (iOS). Lo consumen solo los builds que suben a Play o TestFlight; el siguiente será el último tag build/N + 1.',
      true,
    )
    .write();
}

run(main);
