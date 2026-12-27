import { describe, expect, it } from 'vitest';

import {
  duration,
  parseJobs,
  passed,
  render,
  rows,
  sonar,
  sonarDetail,
  type Context,
  type Job,
} from '../src/render.js';

const PIPELINE = parseJobs('validation=Validate\npr-lint=PR lint\nquality=Quality\nsecurity=Security\n');

const job = (name: string, conclusion: string, start: string, end: string, steps: [string, string][] = []): Job => ({
  name,
  status: 'completed',
  conclusion,
  started_at: `2026-12-20T10:${start}Z`,
  completed_at: `2026-12-20T10:${end}Z`,
  html_url: `https://x/${encodeURIComponent(name)}`,
  steps: steps.map(([n, c]) => ({ name: n, conclusion: c })),
});

const JOBS: Job[] = [
  job('PR / Validate / Validate · pr', 'success', '00:00', '00:15'),
  job('PR / PR lint / PR lint', 'failure', '00:20', '00:50', [
    ['PR checks', 'success'],
    ['Check commits', 'failure'],
  ]),
  job('PR / Quality / Quality', 'success', '00:20', '07:41', [['Sonar', 'failure']]),
  job('PR / Quality / Helm', 'success', '00:20', '08:02'),
  { ...job('PR / PR gate', 'success', '09:00', '09:00'), status: 'in_progress', conclusion: null },
];

const CTX: Context = {
  event: 'pull_request',
  ref: '12/merge',
  sha: 'abcdef1234567',
  pr: 12,
  title: 'feat(cards): agrega <b>tarjetas</b> | x',
  head: 'feature/cards',
  base: 'main',
  author: 'dev1',
  runNumber: 45,
  attempt: 1,
  runUrl: 'https://github.com/o/r/actions/runs/1/attempts/1',
};

describe('pr-gate', () => {
  it('detalla jobs fallidos, avisos, omitidos y duración', () => {
    const needs = {
      validation: { result: 'success' },
      'pr-lint': { result: 'failure' },
      quality: { result: 'success' },
      security: { result: 'skipped' },
    };
    const rs = rows(PIPELINE, needs, JOBS, 'false', 'pull_request');
    expect(passed(needs)).toBe(false);
    const md = render(rs, false, CTX, true);
    expect(md).toContain('## PR gate · ❌ Bloqueado');
    expect(md).toContain('| [PR lint](https://x/');
    expect(md).toContain('❌ failure | 30s | Falló: PR lint → Check commits |');
    expect(md).toContain('✅ success | 7m 42s | ⚠️ Con avisos: Sonar |');
    expect(md).toContain('| Security | ⏭️ skipped | — | Sin cambios en la app: no aplica |');
    expect(md).toContain('### Qué revisar');
    expect(md).not.toContain('<b>');
  });

  it('aprueba una ejecución nocturna sin detalle de jobs', () => {
    const needs = {
      validation: { result: 'success' },
      'pr-lint': { result: 'skipped' },
      quality: { result: 'success' },
      security: { result: 'success' },
    };
    const md = render(
      rows(PIPELINE, needs, [], 'true', 'schedule'),
      passed(needs),
      { ...CTX, event: 'schedule', pr: undefined, ref: 'main' },
      false,
    );
    expect(md).toContain('## PR gate · ✅ Aprobado');
    expect(md).toContain('**Ejecución nocturna** · rama `main`');
    expect(md).toContain('| PR lint | ⏭️ skipped | — | Solo en eventos de PR |');
    expect(md).toContain('Sin detalle de jobs');
  });

  it('bloquea si falla PR lint y explica que el análisis no arrancó', () => {
    const needs = {
      validation: { result: 'success' },
      'pr-lint': { result: 'failure' },
      quality: { result: 'skipped' },
      security: { result: 'skipped' },
    };
    const rs = rows(PIPELINE, needs, [], 'true', 'pull_request');
    expect(passed(needs)).toBe(false);
    expect(rs.find((r) => r.key === 'quality')?.reason).toBe('No corrió: falló PR lint (título, ticket o checklist)');
    expect(rs.find((r) => r.key === 'security')?.reason).toBe('No corrió: falló PR lint (título, ticket o checklist)');
  });

  it('bloquea si falla la validación y explica los jobs omitidos', () => {
    const needs = { validation: { result: 'failure' }, quality: { result: 'skipped' } };
    const rs = rows(
      PIPELINE.filter((s) => s.key !== 'pr-lint' && s.key !== 'security'),
      needs,
      [],
      'true',
      'pull_request',
    );
    expect(passed(needs)).toBe(false);
    expect(rs[1]?.reason).toBe('No corrió: falló la validación');
  });

  it('formatea duraciones y valida jobs', () => {
    expect(duration(5)).toBe('5s');
    expect(duration(125)).toBe('2m 5s');
    expect(duration(3720)).toBe('1h 2m');
    expect(() => parseJobs('Quality')).toThrow('línea inválida');
  });

  it('muestra el Quality Gate de Sonar con el enlace de quality o el de respaldo', () => {
    const withOut = {
      validation: { result: 'success' },
      quality: {
        result: 'failure',
        outputs: {
          'sonar-quality-gate': 'ERROR',
          'sonar-dashboard-url': 'https://sonar.x/dashboard?id=k&pullRequest=12',
        },
      },
    };
    const s1 = sonar(withOut, 'https://sonar.x', 'k', { pr: 12, ref: 'main' });
    expect(s1).toEqual({ status: 'ERROR', url: 'https://sonar.x/dashboard?id=k&pullRequest=12' });
    expect(render([], false, { ...CTX, sonar: s1 }, true)).toContain(
      '**SonarQube** · Quality Gate ❌ `ERROR` · [Abrir análisis](https://sonar.x/dashboard?id=k&pullRequest=12)',
    );
    const fallback = sonar(
      { validation: { result: 'success' }, quality: { result: 'success', outputs: {} } },
      'http://sonar.local:9000/',
      'org_app',
      { ref: 'main' },
    );
    expect(fallback).toEqual({ status: '', url: 'http://sonar.local:9000/dashboard?id=org_app&branch=main' });
    expect(
      sonar({ validation: { result: 'success' }, quality: { result: 'skipped' } }, 'https://sonar.x', 'k', {
        ref: 'main',
      }),
    ).toBeUndefined();
    expect(
      sonar({ quality: { result: 'success', outputs: { 'sonar-dashboard-url': 'javascript:alert(1)' } } }, '', '', {
        ref: 'main',
      }),
    ).toBeUndefined();
  });

  it('muestra condiciones y métricas de Sonar con el enlace al reporte', () => {
    const summary = JSON.stringify({
      conditions: [{ name: 'Cobertura', value: '93.1%', threshold: '≥ 50.0%', ok: true }],
      metrics: [{ name: 'Cober|tura <b>', new: '93.1%', total: '70.3%' }],
      issues: 0,
      hotspots: 2,
    });
    const s = sonar(
      {
        quality: {
          result: 'success',
          outputs: {
            'sonar-quality-gate': 'OK',
            'sonar-dashboard-url': 'https://sonar.x/dashboard?id=k',
            'sonar-summary': summary,
          },
        },
      },
      '',
      '',
      { pr: 1, ref: 'main' },
    )!;
    const md = render([], true, { ...CTX, sonar: { ...s, reportUrl: 'https://x/artifacts/9' } }, true);
    expect(md).toContain('### SonarQube · Quality Gate ✅ `OK`');
    expect(md).toContain(
      '**0** issues · **2** hotspots por revisar · [Abrir en SonarQube](https://sonar.x/dashboard?id=k)',
    );
    expect(md).toContain('[Descargar reporte](https://x/artifacts/9)');
    expect(md).toContain('| Cobertura | 93.1% | ≥ 50.0% | ✅ |');
    expect(md).toContain('| Cober tura b | 93.1% | 70.3% |');
    expect(md).not.toContain('Abrir análisis');
  });

  it('ignora un detalle de Sonar inválido y mantiene la línea resumida', () => {
    for (const bad of [undefined, '', '{roto', 'null', '[]', '{"metrics":"x"}'])
      expect(sonarDetail(bad)).toBeUndefined();
  });
});
