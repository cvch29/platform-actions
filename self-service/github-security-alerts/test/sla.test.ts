import { describe, expect, it } from 'vitest';

import { bySquad, parseSla, severity, type Alert } from '../src/sla.js';

describe('github-security-alerts', () => {
  it('SLA y severidad', () => {
    expect(parseSla('high=15').high).toBe(15);
    expect(parseSla('').critical).toBe(7);
    expect(() => parseSla('alta=3')).toThrow();
    expect([severity('error'), severity('moderate'), severity(null)]).toEqual(['high', 'medium', 'low']);
  });

  it('agrupa por equipo y ordena por vencidas', () => {
    const a = (repo: string, sev: Alert['severity'], created: string, type: Alert['type'] = 'code'): Alert => ({
      repo,
      type,
      severity: sev,
      created,
      url: '',
    });
    const rows = bySquad(
      [a('x', 'critical', '2026-01-01'), a('y', 'low', '2026-01-01'), a('y', 'critical', '2026-01-09', 'secret')],
      (r) => (r === 'x' ? 'pagos/a' : 'pagos/b'),
      parseSla(''),
      new Date('2026-01-10'),
    );
    expect(rows).toEqual([
      { owner: 'pagos/a', open: 1, critical: 1, high: 0, secrets: 0, overdue: 1 },
      { owner: 'pagos/b', open: 2, critical: 1, high: 0, secrets: 1, overdue: 0 },
    ]);
  });
});
