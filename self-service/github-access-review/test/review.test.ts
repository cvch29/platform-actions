import { describe, expect, it } from 'vitest';

import { countByKind, reviewCollaborators, reviewTeams, toCsv } from '../src/review.js';

describe('github-access-review', () => {
  it('solo equipos ajenos con escritura', () => {
    const teams = [
      { slug: 'squad-pagos-a', permission: 'maintain' },
      { slug: 'tribu-pagos', permission: 'pull' },
      { slug: 'devsecops', permission: 'admin' },
      { slug: 'squad-ventas-b', permission: 'push' },
      { slug: 'squad-ventas-c', permission: 'pull' },
    ];
    expect(reviewTeams('ms-a', teams, { tribu: 'pagos', squad: 'a' }, 'devsecops').map((f) => f.who)).toEqual([
      'squad-ventas-b',
    ]);
  });

  it('colaboradores, conteo y CSV sin fórmulas', () => {
    const f = reviewCollaborators('ms-a', [
      { login: 'ext', role: 'write', outside: true },
      { login: 'ana', role: 'admin', outside: false },
    ]);
    expect(f.map((x) => x.kind)).toEqual(['colaborador externo', 'admin directo']);
    expect(countByKind([...f, f[0]!])[0]).toEqual(['colaborador externo', 2]);
    expect(toCsv([{ kind: '=1+1', who: 'a,b', where: 'x', detail: '' }])).toContain(`'=1+1,"a,b",x,`);
  });
});
