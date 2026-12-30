import { describe, expect, it } from 'vitest';

import { keys, merge, parseCurrent, parseFound } from '../src/merge.js';

const id = '11111111-2222-3333-4444-555555555555';
const android = {
  vertical: 'tribu-canales-digitales',
  grupo: 'cash',
  technology: 'android',
  client_id: id,
  key_vault: 'kv-cdig-android-dev',
};
const java = {
  vertical: 'tribu-canales-digitales',
  grupo: 'apificacion',
  technology: 'java',
  client_id: id,
  key_vault: 'kv-cdig-ms-dev',
};

describe('publicación de identidades', () => {
  it('una clave por identidad', () => {
    expect(keys(android, 'dev')).toEqual(['tribu-canales-digitales/cash/android/dev']);
  });
  it('reemplaza solo las claves del ambiente', () => {
    const current = {
      'tribu-canales-digitales/viejo/java/dev': { client_id: id, key_vault: 'kv-cdig-ms-dev' },
      'tribu-canales-digitales/cash/android/qa': { client_id: id, key_vault: 'kv-cdig-android-qa' },
    };
    expect(Object.keys(merge(current, 'dev', [android, java]))).toEqual([
      'tribu-canales-digitales/apificacion/java/dev',
      'tribu-canales-digitales/cash/android/dev',
      'tribu-canales-digitales/cash/android/qa',
    ]);
    expect(merge(current, 'dev', [])).toEqual({
      'tribu-canales-digitales/cash/android/qa': current['tribu-canales-digitales/cash/android/qa'],
    });
  });
  it('valida lo que publica', () => {
    expect(parseFound(JSON.stringify([android]))).toEqual([android]);
    expect(() => parseFound(JSON.stringify([{ ...android, client_id: 'x' }]))).toThrow('UUID');
    expect(() => parseFound(JSON.stringify([{ ...android, grupo: 'Cash' }]))).toThrow('grupo');
    expect(() => parseFound(JSON.stringify([{ ...android, technology: '' }]))).toThrow('technology');
    expect(() => parseFound('{}')).toThrow('lista');
  });
  it('variable inexistente o inválida', () => {
    expect(parseCurrent(null)).toEqual({});
    expect(() => parseCurrent('[]')).toThrow('objeto');
  });
});
