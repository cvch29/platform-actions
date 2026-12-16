import { describe, expect, it } from 'vitest';

import { parseTribuTeam, tribuTeams } from '../src/teams.js';

describe('teams', () => {
  it('tribuTeams / parseTribuTeam', () => {
    expect(tribuTeams('canales')).toEqual({ dev: 'canales-dev', lt: 'canales-dev-lt', qa: 'canales-qa' });
    expect(parseTribuTeam('canales-dev-lt')).toEqual({ tribu: 'canales', role: 'dev-lt' });
    expect(parseTribuTeam('canales-dev')).toEqual({ tribu: 'canales', role: 'dev' });
    expect(parseTribuTeam('banca-movil-qa')).toEqual({ tribu: 'banca-movil', role: 'qa' });
    expect(parseTribuTeam('security-glb')).toBeNull();
    expect(parseTribuTeam('tribu-canales')).toBeNull();
  });
});
