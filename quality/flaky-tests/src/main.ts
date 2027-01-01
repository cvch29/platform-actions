import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { client, message, tolerant } from '@platform-actions/lib/github';
import { int, list, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { detect, type Sample } from './flaky.js';

const PREFIX = 'test-results-';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const days = int('days', 1, 90);
  const maxArtifacts = int('max-artifacts', 1, 200);
  const minFlips = int('min-flips', 2, 20);
  const repos = list(core.getInput('repositories'));
  for (const r of repos) if (!RX.repoName.test(r)) fail(`repositorio inválido: ${r}`);
  const gh = client(str('token', { required: true }));
  const since = Date.now() - days * 86_400_000;

  const rows: string[][] = [];
  const work = await mkdtemp(join(tmpdir(), 'flaky-'));
  try {
    for (const repo of repos) {
      const all = await tolerant(
        gh.rest.actions.listArtifactsForRepo({ owner: org, repo, per_page: 100 }).then((r) => r.data.artifacts),
        [],
      );
      const mine = all
        .filter((a) => a.name.startsWith(PREFIX) && !a.expired && a.workflow_run?.head_sha)
        .filter((a) => new Date(a.created_at ?? 0).getTime() >= since)
        .slice(0, maxArtifacts);
      const samples: Sample[] = [];
      for (const a of mine) {
        try {
          const zip = join(work, `${a.id}.zip`);
          const res = await gh.rest.actions.downloadArtifact({
            owner: org,
            repo,
            artifact_id: a.id,
            archive_format: 'zip',
          });
          await writeFile(zip, Buffer.from(res.data as ArrayBuffer));
          const out = await getExecOutput('unzip', ['-p', zip, 'test-results.json'], { silent: true });
          samples.push({
            sha: a.workflow_run!.head_sha!,
            branch: a.workflow_run!.head_branch ?? '',
            at: a.created_at ?? '',
            tests: JSON.parse(out.stdout) as Sample['tests'],
          });
        } catch (e) {
          log.warn(`${repo}: artifact ${a.name} ilegible (${message(e)})`);
        }
      }
      for (const f of detect(samples, minFlips))
        rows.push([repo, f.name, String(f.sameCommit), String(f.flips), `${f.failures}/${f.runs}`]);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }

  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const s = core.summary.addHeading(`Pruebas intermitentes · últimos ${days} días`, 3);
  if (!rows.length) s.addRaw('Ninguna detectada.', true);
  else
    s.addTable([
      ['Repositorio', 'Prueba', 'Pasa y falla en el mismo commit', 'Alternancias', 'Fallos / corridas'].map((data) => ({
        data,
        header: true,
      })),
      ...rows.slice(0, 200).map((r) => r.map(esc)),
    ]);
  await s.write();
  core.setOutput('count', rows.length);
}

run(main);
