import { describe, expect, it } from 'vitest';

import { apply, key, parse, query, serialize, validate, type Catalog, type Entry } from '../src/registro.js';

const catalog: Catalog = {
  tribus: { canales: { squads: ['pagos', 'onboarding'] } },
  dominios: { 'mobile-android': { grants: ['key-vault-secrets'] }, 'backend-ms': { grants: ['key-vault-secrets'] } },
};
const pagos: Entry = { tribu: 'canales', squad: 'pagos', dominio: 'mobile-android' };
const onboarding: Entry = { tribu: 'canales', squad: 'onboarding', dominio: 'backend-ms' };

describe('registro de identidades', () => {
  it('valida contra el catálogo', () => {
    expect(validate(catalog, pagos)).toEqual([]);
    expect(validate(catalog, { ...pagos, tribu: 'otra' })).toHaveLength(1);
    expect(validate(catalog, { ...pagos, squad: 'ajeno' })[0]).toContain('no pertenece a la tribu');
    expect(validate(catalog, { ...pagos, dominio: 'mobile-ios' })[0]).toContain('catalog/dominios.json');
  });
  it('alta ordenada e idempotente', () => {
    const r = apply([pagos], onboarding, 'alta');
    expect(r.changed).toBe(true);
    expect(r.next.map(key)).toEqual(['canales/onboarding/backend-ms', 'canales/pagos/mobile-android']);
    expect(apply(r.next, pagos, 'alta').changed).toBe(false);
  });
  it('baja, sin cambios si no está y nunca la última de la tribu', () => {
    expect(apply([pagos, onboarding], pagos, 'baja').next).toEqual([onboarding]);
    expect(apply([onboarding], pagos, 'baja').changed).toBe(false);
    const last = apply([pagos], pagos, 'baja');
    expect(last.changed).toBe(false);
    expect(last.error).toContain('prevent_destroy');
  });
  it('lee y escribe registro.json', () => {
    expect(serialize([])).toBe('[]\n');
    expect(parse(serialize([pagos, onboarding]))).toEqual([pagos, onboarding]);
    expect(() => parse('{}')).toThrow('lista');
    expect(() => parse('[{"tribu":"canales"}]')).toThrow('tribu, squad y dominio');
  });
  it('arma la búsqueda de repos por custom properties', () => {
    expect(query(pagos)).toBe('props.tribu:canales props.squad:pagos props.dominio:mobile-android');
  });
});
