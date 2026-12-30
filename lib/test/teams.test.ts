import { describe, expect, it } from 'vitest';

import { verticalTeams } from '../src/teams.js';

describe('teams', () => {
  it('verticalTeams', () => {
    expect(verticalTeams('tribu-canales-digitales')).toEqual({
      dev: 'tribu-canales-digitales-dev',
      lt: 'tribu-canales-digitales-dev-lt',
      qa: 'tribu-canales-digitales-qa',
    });
  });
});
