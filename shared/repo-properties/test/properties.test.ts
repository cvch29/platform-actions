import { expect, it, describe as suite } from 'vitest';

import { domainOf, normalize, ownerGroup, rows } from '../src/properties.js';

suite('custom properties del repo', () => {
  it('conserva textos y listas, descarta vacíos', () => {
    expect(
      normalize([
        { property_name: 'cp_vertical', value: 'tribu-canales-digitales' },
        { property_name: 'cp_squad', value: '' },
        { property_name: 'tags', value: ['a', 'b'] },
        { property_name: 'otra', value: null },
      ]),
    ).toEqual({ cp_vertical: 'tribu-canales-digitales', tags: 'a,b' });
  });

  it('deriva el dominio del prefijo del repo', () => {
    expect(domainOf('ms-products-tbd')).toBe('backend-ms');
    expect(domainOf('mic-pagos')).toBe('backend-ms');
    expect(domainOf('fn-notifications-python')).toBe('backend-fun');
    expect(domainOf('fun-alertas')).toBe('backend-fun');
    expect(domainOf('api-orders')).toBe('backend-api');
    expect(domainOf('app-saveio-android')).toBe('mobile');
    expect(domainOf('lib-commons-java')).toBe('library');
    expect(domainOf('db-clientes')).toBe('database');
    expect(domainOf('mobile-chaos-sdk')).toBe('');
    expect(domainOf('msx-algo')).toBe('');
  });

  it('squad y team son excluyentes', () => {
    expect(ownerGroup({ cp_squad: 'cash' })).toEqual({ kind: 'squad', value: 'cash', error: '' });
    expect(ownerGroup({ cp_team: 'apificacion' })).toEqual({ kind: 'team', value: 'apificacion', error: '' });
    expect(ownerGroup({})).toEqual({ kind: '', value: '', error: '' });
    expect(ownerGroup({ cp_squad: 'cash', cp_team: 'apificacion' }).error).toMatch(/excluyentes/);
  });

  it('agrupa, marca las que faltan y deja las desconocidas al final', () => {
    const r = rows({
      cp_vertical: 'tribu-canales-digitales',
      cp_squad: 'cash',
      cp_technology: 'android',
      dominio: 'mobile',
      cp_sonar_quality_gate: 'QG-Mobile',
      sonar_quality_gate: 'QG_Backend',
      zeta: 'z',
    });
    expect(rows({ proyecto: 'migracion-sap' })[1]).toEqual(['', 'proyecto', 'migracion-sap']);
    expect(r).toEqual([
      ['Ownership', 'cp_vertical', 'tribu-canales-digitales'],
      ['', 'cp_squad', 'cash'],
      ['Componente', 'cp_technology', 'android'],
      ['', 'dominio', 'mobile'],
      ['Calidad', 'cp_sonar_quality_gate', 'QG-Mobile'],
      ['', 'sonar_quality_gate', 'QG_Backend'],
      ['Otras', 'zeta', 'z'],
    ]);
  });
});
