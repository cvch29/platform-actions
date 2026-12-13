import { describe, expect, it } from 'vitest';

import { blocking, deploymentEvent, selector } from '../src/event.js';

describe('dynatrace-deployment', () => {
  it('selector', () => {
    expect(
      selector('type(SERVICE),tag("app:{{service}}"),tag("env:{{ environment }}")', {
        service: 'ms-a',
        environment: 'prod',
      }),
    ).toBe('type(SERVICE),tag("app:ms-a"),tag("env:prod")');
    expect(() => selector('{{version}}', { service: 'a', environment: 'b' })).toThrow();
  });

  it('deploymentEvent', () => {
    const e = deploymentEvent(
      {
        service: 'ms-a',
        version: 'v1.0.0',
        environment: 'prod',
        repository: 'o/r',
        sha: 'abc',
        runUrl: 'https://r',
        actor: 'ana',
      },
      'x',
    );
    expect(e.eventType).toBe('CUSTOM_DEPLOYMENT');
    expect(e.properties['dt.event.deployment.version']).toBe('v1.0.0');
    expect(e.properties['dt.event.deployment.ci_back_link']).toBe('https://r');
  });

  it('blocking', () => {
    const p = (id: string, sev: string, start: number, status = 'OPEN') => ({
      displayId: id,
      title: id,
      severityLevel: sev,
      status,
      startTime: start,
    });
    const list = [
      p('P-1', 'ERROR', 100),
      p('P-2', 'AVAILABILITY', 50),
      p('P-3', 'PERFORMANCE', 200, 'CLOSED'),
      p('P-4', 'RESOURCE_CONTENTION', 150),
    ];
    expect(blocking(list, 100, ['error', 'availability']).map((x) => x.displayId)).toEqual(['P-1']);
    expect(blocking(list, 100, []).map((x) => x.displayId)).toEqual(['P-1', 'P-4']);
  });
});
