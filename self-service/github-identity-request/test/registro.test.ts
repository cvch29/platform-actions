import { describe, expect, it } from 'vitest';

import { apply, key, parse, query, serialize, stacksOf, validate, type Catalog, type Entry } from '../src/registro.js';

const catalog: Catalog = {
  unidades: { 'canales-digitales': { equipos: ['pagos', 'onboarding'] } },
  dominios: {
    mobile: {
      grants: ['key-vault-secrets'],
      stacks: ['android', 'ios'],
      key_vault_por_stack: { android: 'android', ios: 'ios' },
    },
    'backend-ms': { grants: ['key-vault-secrets'], stacks: ['java', 'nodejs'], key_vault: 'ms' },
  },
};
const pagos: Entry = { unidad: 'canales-digitales', equipo: 'pagos', dominio: 'mobile', stack: 'android' };
const onboarding: Entry = { unidad: 'canales-digitales', equipo: 'onboarding', dominio: 'backend-ms' };

describe('registro de identidades', () => {
  it('valida contra el catálogo', () => {
    expect(validate(catalog, pagos)).toEqual([]);
    expect(validate(catalog, onboarding)).toEqual([]);
    expect(validate(catalog, { ...pagos, unidad: 'otra' })).toHaveLength(1);
    expect(validate(catalog, { ...pagos, equipo: 'ajeno' })[0]).toContain('no pertenece a la unidad');
    expect(validate(catalog, { ...pagos, dominio: 'infra' })[0]).toContain('catalog/dominios.json');
  });
  it('stack: obligatorio con identidad por stack, prohibido en los demás', () => {
    expect(validate(catalog, { unidad: 'canales-digitales', equipo: 'pagos', dominio: 'mobile' })[0]).toContain(
      'indica stack',
    );
    expect(validate(catalog, { ...pagos, stack: 'react-native' })[0]).toContain('no pertenece al dominio');
    expect(validate(catalog, { ...onboarding, stack: 'java' })[0]).toContain('deja stack vacío');
  });
  it('una identidad cubre el stack indicado o todos los del dominio', () => {
    expect(stacksOf(catalog.dominios.mobile!, pagos)).toEqual(['android']);
    expect(stacksOf(catalog.dominios['backend-ms']!, onboarding)).toEqual(['java', 'nodejs']);
  });
  it('alta ordenada e idempotente', () => {
    const r = apply([pagos], onboarding, 'alta');
    expect(r.changed).toBe(true);
    expect(r.next.map(key)).toEqual([
      'canales-digitales/onboarding/backend-ms',
      'canales-digitales/pagos/mobile/android',
    ]);
    expect(apply(r.next, pagos, 'alta').changed).toBe(false);
  });
  it('baja, sin cambios si no está y nunca la última de la unidad', () => {
    expect(apply([pagos, onboarding], pagos, 'baja').next).toEqual([onboarding]);
    expect(apply([onboarding], pagos, 'baja').changed).toBe(false);
    const last = apply([pagos], pagos, 'baja');
    expect(last.changed).toBe(false);
    expect(last.error).toContain('prevent_destroy');
  });
  it('lee y escribe registro.json', () => {
    expect(serialize([])).toBe('[]\n');
    expect(parse(serialize([pagos, onboarding]))).toEqual([pagos, onboarding]);
    expect(serialize([onboarding])).not.toContain('stack');
    expect(() => parse('{}')).toThrow('lista');
    expect(() => parse('[{"unidad":"canales-digitales"}]')).toThrow('unidad, equipo y dominio');
  });
  it('arma la búsqueda de repos por custom properties', () => {
    expect(query(pagos)).toBe(
      'props.unidad:canales-digitales props.equipo:pagos props.dominio:mobile props.stack:android',
    );
    expect(query(onboarding)).toBe('props.unidad:canales-digitales props.equipo:onboarding props.dominio:backend-ms');
  });
});
