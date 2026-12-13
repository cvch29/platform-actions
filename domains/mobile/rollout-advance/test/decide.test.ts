import { describe, expect, it } from 'vitest';

import { apply, decide, parseSteps, worst } from '../src/decide.js';

const L = { maxCrash: 0.01, maxAnr: 0.005, haltFactor: 2, minUsers: 100 };
const h = (crashRate: number, anrRate = 0, users = 1000) => ({ crashRate, anrRate, users });

describe('rollout-advance', () => {
  it('decide', () => {
    const steps = [0.1, 0.2, 0.5];
    expect(decide(h(0.001), 0.1, steps, L)).toEqual({ action: 'advance', to: 0.2 });
    expect(decide(h(0.001), 0.5, steps, L)).toEqual({ action: 'advance', to: 1 });
    expect(decide(h(0.015), 0.1, steps, L).action).toBe('hold');
    expect(decide(h(0.03), 0.1, steps, L).action).toBe('halt');
    expect(decide(h(0, 0.02), 0.1, steps, L).action).toBe('halt');
    expect(decide(null, 0.1, steps, L).action).toBe('hold');
    expect(decide(h(0, 0, 5), 0.1, steps, L).action).toBe('hold');
    expect(decide(h(0), 1, steps, L).action).toBe('done');
  });

  it('apply', () => {
    const rel = [
      { name: '2.0.0', versionCodes: ['20'], status: 'inProgress', userFraction: 0.1 },
      { name: '1.0.0', versionCodes: ['10'], status: 'completed' },
    ];
    expect(apply(rel, { action: 'advance', to: 0.2 })[0]).toMatchObject({ userFraction: 0.2, status: 'inProgress' });
    expect(apply(rel, { action: 'advance', to: 1 })).toEqual([
      { name: '2.0.0', versionCodes: ['20'], status: 'completed' },
    ]);
    expect(apply(rel, { action: 'halt' })[0]).toMatchObject({ status: 'halted', userFraction: 0.1 });
    expect(() => apply([rel[1]!], { action: 'halt' })).toThrow('rollout en curso');
  });

  it('parseSteps y worst', () => {
    expect(parseSteps('0.1, 0.5,1')).toEqual([0.1, 0.5, 1]);
    expect(() => parseSteps('10,50')).toThrow('fracciones');
    const row = (c: string, u: string) => ({
      metrics: [
        { metric: 'm', decimalValue: { value: c } },
        { metric: 'distinctUsers', decimalValue: { value: u } },
      ],
    });
    expect(worst([row('0.01', '50'), row('0.02', '30')], 'm')).toEqual({ rate: 0.02, users: 50 });
  });
});
