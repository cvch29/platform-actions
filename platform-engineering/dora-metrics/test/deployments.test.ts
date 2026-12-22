import { describe, expect, it } from 'vitest';

import {
  add,
  classify,
  emptyTally,
  isEmpty,
  runIdOf,
  successRate,
  tally,
  type Deployment,
} from '../src/deployments.js';

const d = (
  environment: Deployment['environment'],
  outcome: Deployment['outcome'],
  runId: number | null = null,
): Deployment => ({
  environment,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  outcome,
  runId,
});

describe('deployments', () => {
  it('clasifica por todos los estados, no solo el último', () => {
    expect(classify(['INACTIVE', 'SUCCESS', 'IN_PROGRESS'])).toBe('success');
    expect(classify(['FAILURE', 'IN_PROGRESS'])).toBe('failure');
    expect(classify(['ERROR'])).toBe('failure');
    expect(classify(['IN_PROGRESS', 'QUEUED'])).toBe('pending');
    expect(classify(['WAITING'])).toBe('pending');
    expect(classify(['INACTIVE'])).toBe('unknown');
    expect(classify([])).toBe('unknown');
  });

  it('lee el run del log url', () => {
    expect(runIdOf('https://github.com/o/r/actions/runs/123/job/456')).toBe(123);
    expect(runIdOf('https://github.com/o/r/actions/runs/789')).toBe(789);
    expect(runIdOf('https://github.com/o/r/actions/runs/42?check_suite_focus=true')).toBe(42);
    expect(runIdOf('https://github.com/o/r/runs/456')).toBeNull();
    expect(runIdOf(null)).toBeNull();
  });

  it('separa los rollbacks y cuenta por ambiente', () => {
    const t = tally(
      [
        d('prod', 'success', 1),
        d('prod', 'failure', 2),
        d('prod', 'success', 9),
        d('dev', 'success'),
        d('qa', 'pending'),
        d('qa', 'unknown'),
      ],
      new Set([9]),
    );
    expect(t.prod).toEqual({ success: 1, failure: 1, rollbacks: 1, pending: 0, unknown: 0 });
    expect(t.dev.success).toBe(1);
    expect([t.qa.pending, t.qa.unknown]).toEqual([1, 1]);
    expect(successRate(t.prod)).toBe(50);
    expect(successRate(t.qa)).toBeNull();
    expect(isEmpty(emptyTally())).toBe(true);
    expect(add(t.prod, t.dev).success).toBe(2);
  });
});
