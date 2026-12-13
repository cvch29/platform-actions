import { describe, expect, it } from 'vitest';

import { bump, compare, highest, nextPatch, parse } from '../src/semver.js';

describe('semver', () => {
  it('parse / compare / highest', () => {
    expect(parse('v1.2.3')).toEqual([1, 2, 3]);
    expect(parse('1.2.3-rc.1')).toBeNull();
    expect(compare('1.10.0', 'v1.9.9')).toBeGreaterThan(0);
    expect(highest(['v1.2.0', 'v1.10.0-rc.1', 'v1.9.0', 'x'])).toBe('v1.9.0');
    expect(highest([])).toBeNull();
  });
  it('nextPatch / bump', () => {
    expect(nextPatch('v1.2.3')).toBe('1.2.4');
    expect(bump('1.2.3', 'fix: a\nchore: b')).toBe('1.2.4');
    expect(bump('1.2.3', 'feat(api): a')).toBe('1.3.0');
    expect(bump('1.2.3', 'feat!: a')).toBe('2.0.0');
    expect(bump('1.2.3', 'fix: a\n\nBREAKING CHANGE: x')).toBe('2.0.0');
  });
});
