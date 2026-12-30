import { describe, expect, it } from 'vitest';

import { parseJUnit, renderReport } from '../src/report.js';

const FUZZ = `<?xml version="1.0" encoding="utf-8"?>
<testsuites><testsuite name="schemathesis" tests="3" failures="1" errors="0">
<testcase name="GET /api/v1/products" time="1.25"/>
<testcase name="POST /api/v1/products" time="2.5"><failure type="failure" message="1. Server error | 500">Server error

Reproduce with: curl -X POST &quot;http://127.0.0.1:8080/api/v1/products&quot; -d &apos;{}&apos;</failure></testcase>
<testcase name="DELETE /api/v1/products/{id}" time="0.1"><skipped message="excluded"/></testcase>
</testsuite></testsuites>`;

const KARATE = `<testsuite failures="1" name="e2e/features/orders.feature" skipped="0" tests="2" time="0.4">
<testcase classname="e2e.features.orders" name="crea una orden" time="0.2"><failure message="match failed: EQUALS"><![CDATA[match failed: EQUALS
  $ | not equal (NUMBER:NUMBER)
  500
  201]]></failure></testcase>
<testcase classname="e2e.features.orders" name="lista órdenes" time="0.2"></testcase>
</testsuite>`;

describe('parseJUnit', () => {
  it('lee casos ok, fallidos y omitidos con su mensaje', () => {
    const cases = parseJUnit(FUZZ);
    expect(cases.map((c) => c.status)).toEqual(['ok', 'failure', 'skipped']);
    expect(cases[1]?.message).toBe('1. Server error | 500');
    expect(cases[1]?.text).toContain('curl -X POST "http://127.0.0.1:8080/api/v1/products" -d \'{}\'');
    expect(cases[0]?.seconds).toBe(1.25);
  });

  it('lee CDATA y classname de Karate', () => {
    const cases = parseJUnit(KARATE);
    expect(cases).toHaveLength(2);
    expect(cases[0]?.classname).toBe('e2e.features.orders');
    expect(cases[0]?.text).toContain('not equal (NUMBER:NUMBER)');
    expect(cases[1]?.status).toBe('ok');
  });
});

describe('renderReport', () => {
  const base = {
    stack: 'spring',
    dependencies: [{ name: 'inventory', env: 'INVENTORY_URL', url: 'http://127.0.0.1:4010', origin: 'repo', mock: '' }],
    service: {
      url: 'http://127.0.0.1:8080',
      framework: 'spring',
      readiness: '/actuator/health/readiness',
      warnings: [],
    },
    violations: [],
    testsLog: '',
  };

  it('muestra fases, entorno y casos con fallas escapando los pipes', () => {
    const md = renderReport({
      ...base,
      phases: [
        { name: 'fuzz', ok: false, detail: 'código de salida 1' },
        { name: 'karate', ok: false, detail: 'código de salida 1' },
      ],
      fuzz: parseJUnit(FUZZ),
      karate: parseJUnit(KARATE),
    });
    expect(md).toContain('### E2E con mocks · spring: 2 fase(s) con fallas');
    expect(md).toContain(
      '| inventory | `INVENTORY_URL=http://127.0.0.1:4010` · contrato repo · respuestas del contrato |',
    );
    expect(md).toContain('| POST /api/v1/products | Falla | 1. Server error \\| 500 |');
    expect(md).toContain('1 OK · 1 con fallas · 1 omitidos');
    expect(md).toContain('e2e.features.orders · crea una orden');
    expect(md).toContain('<details><summary>Todos los casos (3)</summary>');
  });

  it('incluye violaciones de contrato y el log de pruebas solo si fallan', () => {
    const md = renderReport({
      ...base,
      phases: [
        { name: 'pruebas', ok: false, detail: 'código de salida 1' },
        { name: 'contratos', ok: false, detail: '1 llamadas o respuestas fuera de contrato' },
      ],
      fuzz: [],
      karate: [],
      violations: ['prism-inventory.log: ✖ error Violation: response.body must have required property id'],
      testsLog: 'FAILED OrderTest > crea()',
    });
    expect(md).toContain('#### Llamadas fuera de contrato');
    expect(md).toContain('Violation: response.body');
    expect(md).toContain('FAILED OrderTest > crea()');
    const ok = renderReport({
      ...base,
      phases: [{ name: 'pruebas', ok: true, detail: 'ok' }],
      fuzz: [],
      karate: [],
      testsLog: 'todo bien',
    });
    expect(ok).not.toContain('Últimas líneas');
    expect(ok).toContain(': OK');
  });
});
