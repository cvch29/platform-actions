import { describe, expect, it } from 'vitest';

import { accessResult } from '../src/access.js';

describe('github-repo-access', () => {
  it('grant / revoke idempotentes', () => {
    expect(accessResult(null, 'grant', 'pull')).toBe('otorgado (pull)');
    expect(accessResult('pull', 'grant', 'push')).toBe('pull → push');
    expect(accessResult('push', 'grant', 'push')).toBeNull();
    expect(accessResult('push', 'revoke', 'pull')).toBe('revocado');
    expect(accessResult(null, 'revoke', 'pull')).toBeNull();
  });
});
