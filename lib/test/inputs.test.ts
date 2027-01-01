import { describe, expect, it } from 'vitest';

import { RX } from '../src/inputs.js';

describe('RX.login / RX.user', () => {
  it('acepta logins de github.com y de Enterprise Managed Users', () => {
    for (const l of ['cvch29', 'christian-vidal', 'christian-vidal-ch_mibanco', 'ana_mb1']) {
      expect(RX.login.test(l)).toBe(true);
      expect(RX.user.test(l)).toBe(true);
    }
    expect(RX.login.test('dependabot[bot]')).toBe(true);
  });

  it('rechaza formatos inválidos', () => {
    for (const l of ['-ana', 'ana_', '_ana', 'ana__mb', 'ana_mb_x', 'ana mb', 'ana;rm']) {
      expect(RX.login.test(l)).toBe(false);
      expect(RX.user.test(l)).toBe(false);
    }
    expect(RX.user.test('ana--mb')).toBe(false);
    expect(RX.user.test('dependabot[bot]')).toBe(false);
  });
});
