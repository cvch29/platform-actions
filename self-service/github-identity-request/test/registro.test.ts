import { describe, expect, it } from 'vitest';

import { apply, key, parse, query, serialize, subject, validate, type Catalog, type Entry } from '../src/registro.js';

const catalog: Catalog = {
  verticales: { 'tribu-canales-digitales': { squads: ['cash', 'bifrost'], teams: ['apificacion'] } },
  tecnologias: {
    android: { grants: ['key-vault-secrets'], key_vault: 'android' },
    java: { grants: ['key-vault-secrets', 'registry-push'], key_vault: 'ms' },
  },
};
const cash: Entry = { vertical: 'tribu-canales-digitales', squad: 'cash', technology: 'android' };
const api: Entry = { vertical: 'tribu-canales-digitales', team: 'apificacion', technology: 'java' };

describe('registro de identidades', () => {
  it('valida contra el catálogo', () => {
    expect(validate(catalog, cash)).toEqual([]);
    expect(validate(catalog, api)).toEqual([]);
    expect(validate(catalog, { ...cash, vertical: 'otra' })).toHaveLength(1);
    expect(validate(catalog, { ...cash, squad: 'ajeno' })[0]).toContain('no pertenece a la vertical');
    expect(validate(catalog, { ...api, team: 'ajeno' })[0]).toContain('no pertenece a la vertical');
    expect(validate(catalog, { ...cash, technology: 'cobol' })[0]).toContain('catalog/tecnologias.json');
  });
  it('squad y team son excluyentes', () => {
    expect(validate(catalog, { vertical: 'tribu-canales-digitales', technology: 'java' })[0]).toContain('excluyentes');
    expect(validate(catalog, { ...cash, team: 'apificacion' })[0]).toContain('excluyentes');
  });
  it('clave, búsqueda y subject según squad o team', () => {
    expect(key(cash)).toBe('tribu-canales-digitales/cash/android');
    expect(query(cash)).toBe(
      'props.cp_vertical:tribu-canales-digitales props.cp_squad:cash props.cp_technology:android',
    );
    expect(query(api)).toBe(
      'props.cp_vertical:tribu-canales-digitales props.cp_team:apificacion props.cp_technology:java',
    );
    expect(subject(api)).toBe(
      'repository_owner_id:<org>:repo_property_cp_vertical:tribu-canales-digitales:repo_property_cp_team:apificacion:repo_property_cp_technology:java:environment:<ambiente>',
    );
  });
  it('alta ordenada e idempotente', () => {
    const r = apply([cash], api, 'alta');
    expect(r.changed).toBe(true);
    expect(r.next.map(key)).toEqual([
      'tribu-canales-digitales/apificacion/java',
      'tribu-canales-digitales/cash/android',
    ]);
    expect(apply(r.next, cash, 'alta').changed).toBe(false);
  });
  it('baja, sin cambios si no está y nunca la última de la vertical', () => {
    expect(apply([cash, api], cash, 'baja').next).toEqual([api]);
    expect(apply([api], cash, 'baja').changed).toBe(false);
    const last = apply([cash], cash, 'baja');
    expect(last.changed).toBe(false);
    expect(last.error).toContain('prevent_destroy');
  });
  it('lee y escribe registro.json', () => {
    expect(serialize([])).toBe('[]\n');
    expect(parse(serialize([cash, api]))).toEqual([cash, api]);
    expect(serialize([cash])).not.toContain('team');
    expect(() => parse('{}')).toThrow('lista');
    expect(() => parse('[{"vertical":"tribu-canales-digitales"}]')).toThrow('vertical y technology');
    expect(() => parse('[{"vertical":"v","technology":"java"}]')).toThrow('squad o team');
  });
});
