import { describe, expect, it } from 'vitest';

import { isLegacyTeam, verticalTeams } from '../src/teams.js';

describe('teams', () => {
  it('verticalTeams', () => {
    expect(verticalTeams('tribu-canales-digitales')).toEqual({
      dev: 'tribu-canales-digitales-dev',
      lt: 'tribu-canales-digitales-dev-lt',
      qa: 'tribu-canales-digitales-qa',
    });
  });

  it('isLegacyTeam', () => {
    expect(isLegacyTeam('tribu-canales-digitales')).toBe(true);
    expect(isLegacyTeam('squad-cash')).toBe(true);
    expect(isLegacyTeam('tribu-canales-digitales-dev')).toBe(false);
    expect(isLegacyTeam('tribu-canales-digitales-dev-lt')).toBe(false);
    expect(isLegacyTeam('tribu-canales-digitales-qa')).toBe(false);
    expect(isLegacyTeam('coe-cloud-dev')).toBe(false);
  });
});
