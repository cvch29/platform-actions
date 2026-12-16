import { describe, expect, it } from 'vitest';

import { countByKind, reviewCollaborators, reviewTeams, toCsv } from '../src/review.js';

describe('github-access-review', () => {
  it('solo equipos ajenos con escritura', () => {
    const teams = [
      { slug: 'pagos-dev', permission: 'push' },
      { slug: 'pagos-dev-lt', permission: 'push' },
      { slug: 'pagos-qa', permission: 'push' },
      { slug: 'devsecops-glb', permission: 'admin' },
      { slug: 'security-glb', permission: 'push' },
      { slug: 'operator-glb', permission: 'pull' },
      { slug: 'ventas-dev', permission: 'push' },
      { slug: 'ventas-qa', permission: 'pull' },
    ];
    expect(reviewTeams('ms-a', teams, 'pagos', ['devsecops-glb', 'security-glb']).map((f) => f.who)).toEqual([
      'ventas-dev',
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
