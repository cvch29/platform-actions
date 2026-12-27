import { expect, it, describe as suite } from 'vitest';

import { normalize, rows } from '../src/properties.js';

suite('custom properties del repo', () => {
  it('conserva textos y listas, descarta vacíos', () => {
    expect(
      normalize([
        { property_name: 'unidad', value: 'canales-digitales' },
        { property_name: 'equipo', value: '' },
        { property_name: 'tags', value: ['a', 'b'] },
        { property_name: 'otra', value: null },
      ]),
    ).toEqual({ unidad: 'canales-digitales', tags: 'a,b' });
  });

  it('agrupa, marca las que faltan y deja las desconocidas al final', () => {
    const r = rows({
      unidad: 'canales-digitales',
      dominio: 'mobile',
      stack: 'android',
      property_sonar_quality_gate: 'QG-Mobile',
      zeta: 'z',
    });
    expect(rows({ proyecto: 'migracion-sap' })[2]).toEqual(['', 'proyecto', 'migracion-sap']);
    expect(r).toEqual([
      ['Ownership', 'unidad', 'canales-digitales'],
      ['', 'equipo', '—'],
      ['Componente', 'dominio', 'mobile'],
      ['', 'stack', 'android'],
      ['Flujo', 'branching', '—'],
      ['Calidad', 'sonar_quality_gate', 'QG-Mobile'],
      ['Otras', 'zeta', 'z'],
    ]);
  });
});
