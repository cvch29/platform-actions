import { expect, it, describe as suite } from 'vitest';

import { normalize, rows } from '../src/properties.js';

suite('custom properties del repo', () => {
  it('conserva textos y listas, descarta vacíos', () => {
    expect(
      normalize([
        { property_name: 'tribu', value: 'canales' },
        { property_name: 'squad', value: '' },
        { property_name: 'tags', value: ['a', 'b'] },
        { property_name: 'otra', value: null },
      ]),
    ).toEqual({ tribu: 'canales', tags: 'a,b' });
  });

  it('muestra primero las conocidas y marca las que faltan', () => {
    const r = rows({ tribu: 'canales', zeta: 'z' });
    expect(r.slice(0, 6).map((x) => x[0])).toEqual(['tribu', 'squad', 'dominio', 'family', 'stack', 'branching']);
    expect(r[0]).toEqual(['tribu', 'canales']);
    expect(r[1]).toEqual(['squad', '—']);
    expect(r.at(-1)).toEqual(['zeta', 'z']);
  });
});
