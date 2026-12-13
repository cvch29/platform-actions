import { glob, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { bool, int, str } from '@platform-actions/lib/inputs';

import { parseCoverage, parseJUnit, pct, type Coverage, type Failure, type Tests } from './parse.js';

const MAX_ANNOTATIONS = 30;

async function files(patterns: string): Promise<string[]> {
  const out = new Set<string>();
  for (const p of patterns
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (p.startsWith('/') || p.split('/').includes('..')) fail(`patrón fuera del workspace: ${p}`);
    for await (const f of glob(p, { exclude: (n) => n.includes('node_modules') })) out.add(f);
  }
  return [...out].sort();
}

async function main(): Promise<void> {
  const title = str('title') || 'Pruebas';
  const failOnFailure = bool('fail-on-failure');
  const minCoverage = int('min-coverage', 0, 100);

  const tests: Tests = { total: 0, failed: 0, skipped: 0, time: 0, failures: [], results: {} };
  const reports = await files(core.getInput('junit'));
  for (const f of reports) {
    try {
      const t = parseJUnit(await readFile(f, 'utf8'));
      tests.total += t.total;
      tests.failed += t.failed;
      tests.skipped += t.skipped;
      tests.time += t.time;
      tests.failures.push(...t.failures);
      Object.assign(tests.results, t.results);
    } catch (e) {
      core.warning(`${f}: no es un JUnit XML válido (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  const cov: Coverage = { covered: 0, total: 0 };
  let found = false;
  for (const f of await files(core.getInput('coverage'))) {
    const c = parseCoverage(await readFile(f, 'utf8'));
    if (!c) {
      core.warning(`${f}: formato de cobertura no reconocido (JaCoCo, Cobertura, lcov o Go)`);
      continue;
    }
    cov.covered += c.covered;
    cov.total += c.total;
    found = true;
  }
  const coverage = found ? cov : null;

  const passed = tests.total - tests.failed - tests.skipped;
  core.setOutput('total', tests.total);
  core.setOutput('passed', passed);
  core.setOutput('failed', tests.failed);
  core.setOutput('skipped', tests.skipped);
  if (tests.total) {
    const path = join(process.env.RUNNER_TEMP ?? '.', 'test-results.json');
    await writeFile(path, JSON.stringify(tests.results));
    core.setOutput('results-path', path);
  }
  core.setOutput('coverage', coverage ? pct(coverage) : '');

  tests.failures
    .slice(0, MAX_ANNOTATIONS)
    .forEach((f: Failure) =>
      core.error(f.message, { title: `Prueba fallida: ${f.name}`, ...(f.file ? { file: f.file } : {}) }),
    );

  const s = core.summary.addHeading(title, 3);
  if (!reports.length) s.addRaw('Sin reportes JUnit.', true);
  else
    s.addTable([
      [
        { data: 'Total', header: true },
        { data: 'OK', header: true },
        { data: 'Fallidas', header: true },
        { data: 'Omitidas', header: true },
        { data: 'Duración', header: true },
        { data: 'Cobertura (líneas)', header: true },
      ],
      [
        String(tests.total),
        String(passed),
        tests.failed ? `❌ ${tests.failed}` : '0',
        String(tests.skipped),
        `${tests.time.toFixed(1)} s`,
        coverage ? `${pct(coverage)} %` : '-',
      ],
    ]);
  if (tests.failures.length)
    s.addDetails(
      `Fallidas (${tests.failures.length})`,
      tests.failures
        .slice(0, 100)
        .map((f) => `<b>${f.name.replace(/</g, '&lt;')}</b>: ${f.message.replace(/</g, '&lt;')}`)
        .join('<br>'),
    );
  await s.write();

  if (failOnFailure && tests.failed) fail(`${tests.failed} prueba(s) fallida(s)`);
  if (minCoverage && coverage && pct(coverage) < minCoverage)
    fail(`Cobertura ${pct(coverage)} % por debajo del mínimo ${minCoverage} %`);
  if (minCoverage && !coverage) core.warning('min-coverage definido pero no se encontró reporte de cobertura');
}

run(main);
