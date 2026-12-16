import { describe, expect, it } from 'vitest';

import { classify } from '../src/teams.js';

describe('github-user-offboard', () => {
  it('equipos por rol de tribu (Terraform) y el resto', () => {
    expect(
      classify([
        { slug: 'medios-pago-dev' },
        { slug: 'medios-pago-dev-lt' },
        { slug: 'canales-qa' },
        { slug: 'devsecops-glb' },
        { slug: 'tribu-canales' },
      ]),
    ).toEqual({
      managed: [
        { slug: 'medios-pago-dev', tribu: 'medios-pago', role: 'dev' },
        { slug: 'medios-pago-dev-lt', tribu: 'medios-pago', role: 'dev-lt' },
        { slug: 'canales-qa', tribu: 'canales', role: 'qa' },
      ],
      other: ['devsecops-glb', 'tribu-canales'],
    });
  });
});
