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

  it('agrupa, marca las que faltan y deja las desconocidas al final', () => {
    const r = rows({
      tribu: 'canales',
      dominio: 'mobile',
      stack: 'android',
      property_sonar_quality_gate: 'QG-Mobile',
      zeta: 'z',
    });
    expect(r).toEqual([
      ['Ownership', 'tribu', 'canales'],
      ['', 'squad', '—'],
      ['Componente', 'dominio', 'mobile'],
      ['', 'stack', 'android'],
      ['Flujo', 'branching', '—'],
      ['Calidad', 'sonar_quality_gate', 'QG-Mobile'],
      ['Otras', 'zeta', 'z'],
    ]);
  });
});
