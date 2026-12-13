import { describe, expect, it } from 'vitest';

import { decide, DEFAULT_OPEN_FIELDS, parseTemplate, render } from '../src/template.js';

const V = {
  service: 'ms-orders',
  version: 'v1.2.0',
  environment: 'prod',
  description: 'x',
  repository: 'o/ms-orders',
  sha: 'abc',
  actor: 'ana',
  run_url: 'https://r',
};

describe('ivanti-change', () => {
  it('render reemplaza variables en objetos anidados', () => {
    const out = render(DEFAULT_OPEN_FIELDS, V) as Record<string, string>;
    expect(out.Subject).toBe('[prod] ms-orders v1.2.0');
    expect(out.Description).toContain('Evidencias (pipeline): https://r');
    expect(render({ a: ['{{ service }}', 3] }, V)).toEqual({ a: ['ms-orders', 3] });
  });

  it('variable desconocida falla', () => {
    expect(() => render({ a: '{{ticket}}' }, V)).toThrow('{{ticket}}');
  });

  it('parseTemplate', () => {
    expect(parseTemplate('', { x: 1 })).toEqual({ x: 1 });
    expect(parseTemplate('{"Category":"Software"}', {})).toEqual({ Category: 'Software' });
    expect(() => parseTemplate('[1]', {})).toThrow('objeto JSON');
  });

  it('decide', () => {
    expect(decide('Scheduled', ['Scheduled', 'Approved'], ['Rejected'])).toBe('approved');
    expect(decide('rejected', ['Approved'], ['Rejected', 'Cancelled'])).toBe('rejected');
    expect(decide('Requested', ['Approved'], ['Rejected'])).toBe('pending');
  });
});
