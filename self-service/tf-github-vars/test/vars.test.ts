import { describe, expect, it } from 'vitest';

import { adoptableAccess, adoptedBase, applyAccess, applyMembers, repoVars } from '../src/vars.js';

describe('tf-github-vars', () => {
  it('repoVars: inputs > state > internal y faltantes', () => {
    const { vars, missing } = repoVars(
      { description: 'desde state', tribu: 't', visibility: 'private' },
      { description: '', tribu: 'nueva', squad: '' },
      { name: 'r' },
    );
    expect(vars).toMatchObject({ description: 'desde state', tribu: 'nueva', visibility: 'private', name: 'r' });
    expect(missing).toEqual(['squad', 'family', 'stack', 'branching']);
    expect(repoVars({}, {}, {}).vars.visibility).toBe('internal');
  });
  it('adoptedBase descarta vacíos', () => {
    expect(adoptedBase({ description: null, visibility: 'internal' }, { tribu: 'a', squad: '' })).toEqual({
      visibility: 'internal',
      tribu: 'a',
    });
  });
  it('applyMembers', () => {
    const r = applyMembers({ ana: 'member' }, ['ana', 'bea'], 'add', 'maintainer');
    expect(r.members).toEqual({ ana: 'maintainer', bea: 'maintainer' });
    expect(r.results).toEqual([
      ['ana', 'member → maintainer'],
      ['bea', 'alta (maintainer)'],
    ]);
    expect(applyMembers({ ana: 'member' }, ['ana', 'x'], 'remove', 'member').results).toEqual([
      ['ana', 'baja'],
      ['x', 'no era miembro (gestionado)'],
    ]);
  });
  it('applyAccess / adoptableAccess', () => {
    expect(applyAccess({ t: 'pull' }, 't', 'grant', 'push')).toEqual({ access: { t: 'push' }, result: 'pull → push' });
    expect(applyAccess({ t: 'pull' }, 't', 'revoke', '')).toEqual({ access: {}, result: 'revocado' });
    expect(
      adoptableAccess(
        [
          { slug: 'a', permission: 'admin' },
          { slug: 'p', permission: 'push' },
          { slug: 'b', permission: 'pull' },
        ],
        ['p'],
      ),
    ).toEqual({ b: 'pull' });
  });
});
