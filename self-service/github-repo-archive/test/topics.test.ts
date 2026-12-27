import { describe, expect, it } from 'vitest';

import { withDecommissioned } from '../src/topics.js';

describe('github-repo-archive', () => {
  it('agrega decommissioned una sola vez', () => {
    expect(withDecommissioned(['unidad-canales'])).toEqual(['unidad-canales', 'decommissioned']);
    expect(withDecommissioned(['decommissioned'])).toEqual(['decommissioned']);
  });
});
