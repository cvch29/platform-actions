import { describe, expect, it } from 'vitest';

import { keys, merge, parseCurrent, parseFound } from '../src/merge.js';

const id = '11111111-2222-3333-4444-555555555555';
const mobile = {
  unidad: 'canales',
  equipo: 'pagos',
  dominio: 'mobile',
  stacks: ['android'],
  client_id: id,
  key_vault: 'kv-canales-android-dev',
};
const ms = {
  unidad: 'canales',
  equipo: 'pagos',
  dominio: 'backend-ms',
  stacks: ['java', 'nodejs'],
  client_id: id,
  key_vault: 'kv-canales-ms-dev',
};

describe('publicación de identidades', () => {
  it('una clave por stack de la identidad', () => {
    expect(keys(mobile, 'dev')).toEqual(['canales/pagos/mobile/android/dev']);
    expect(keys(ms, 'dev')).toEqual(['canales/pagos/backend-ms/java/dev', 'canales/pagos/backend-ms/nodejs/dev']);
  });
  it('reemplaza solo las claves del ambiente', () => {
    const current = {
      'canales/viejo/backend-ms/java/dev': { client_id: id, key_vault: 'kv-canales-ms-dev' },
      'canales/pagos/mobile/android/qa': { client_id: id, key_vault: 'kv-canales-android-qa' },
    };
    expect(Object.keys(merge(current, 'dev', [mobile, ms]))).toEqual([
      'canales/pagos/backend-ms/java/dev',
      'canales/pagos/backend-ms/nodejs/dev',
      'canales/pagos/mobile/android/dev',
      'canales/pagos/mobile/android/qa',
    ]);
    expect(merge(current, 'dev', [])).toEqual({
      'canales/pagos/mobile/android/qa': current['canales/pagos/mobile/android/qa'],
    });
  });
  it('valida lo que publica', () => {
    expect(parseFound(JSON.stringify([mobile]))).toEqual([mobile]);
    expect(() => parseFound(JSON.stringify([{ ...mobile, client_id: 'x' }]))).toThrow('UUID');
    expect(() => parseFound(JSON.stringify([{ ...mobile, equipo: 'Pagos' }]))).toThrow('equipo');
    expect(() => parseFound(JSON.stringify([{ ...mobile, stacks: [] }]))).toThrow('stacks');
    expect(() => parseFound('{}')).toThrow('lista');
  });
  it('variable inexistente o inválida', () => {
    expect(parseCurrent(null)).toEqual({});
    expect(() => parseCurrent('[]')).toThrow('objeto');
  });
});
