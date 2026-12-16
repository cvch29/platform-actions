import { describe, expect, it } from 'vitest';

import { tribuTeams } from '../src/teams.js';

describe('teams', () => {
  it('tribuTeams', () => {
    expect(tribuTeams('canales')).toEqual({ dev: 'canales-dev', lt: 'canales-dev-lt', qa: 'canales-qa' });
  });
});
