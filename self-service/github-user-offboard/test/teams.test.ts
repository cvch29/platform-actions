import { describe, expect, it } from 'vitest';

import { classify } from '../src/teams.js';

describe('github-user-offboard', () => {
  it('resuelve tribus y squads con guiones por el equipo padre', () => {
    expect(
      classify([
        { slug: 'tribu-medios-pago', parent: '' },
        { slug: 'squad-medios-pago-checkout-web', parent: 'tribu-medios-pago' },
        { slug: 'devsecops', parent: '' },
        { slug: 'squad-suelto', parent: '' },
      ]),
    ).toEqual({
      managed: [
        { slug: 'tribu-medios-pago', tribu: 'medios-pago', squad: '' },
        { slug: 'squad-medios-pago-checkout-web', tribu: 'medios-pago', squad: 'checkout-web' },
      ],
      other: ['devsecops', 'squad-suelto'],
    });
  });
});
