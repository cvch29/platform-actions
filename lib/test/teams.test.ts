import { describe, expect, it } from 'vitest';

import { unidadTeams } from '../src/teams.js';

describe('teams', () => {
  it('unidadTeams', () => {
    expect(unidadTeams('canales')).toEqual({ dev: 'canales-dev', lt: 'canales-dev-lt', qa: 'canales-qa' });
  });
});
