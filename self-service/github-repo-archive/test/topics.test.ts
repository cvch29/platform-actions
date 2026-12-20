import { describe, expect, it } from 'vitest';

import { withDecommissioned } from '../src/topics.js';

describe('github-repo-archive', () => {
  it('agrega decommissioned una sola vez', () => {
    expect(withDecommissioned(['tribu-canales'])).toEqual(['tribu-canales', 'decommissioned']);
    expect(withDecommissioned(['decommissioned'])).toEqual(['decommissioned']);
  });
});
