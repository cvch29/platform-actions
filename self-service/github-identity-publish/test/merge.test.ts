import { describe, expect, it } from 'vitest';

import { merge, parseCurrent, parseFound } from '../src/merge.js';

const id = '11111111-2222-3333-4444-555555555555';
const found = [
  { tribu: 'canales', squad: 'pagos', dominio: 'mobile-android', client_id: id, key_vault: 'kv-ncd-canales-dev' },
];

describe('publicación de identidades', () => {
  it('reemplaza solo las claves del ambiente', () => {
    const current = {
      'canales/viejo/backend-ms/dev': { client_id: id, key_vault: 'kv-ncd-canales-dev' },
      'canales/pagos/mobile-android/qa': { client_id: id, key_vault: 'kv-ncd-canales-qa' },
    };
    expect(Object.keys(merge(current, 'dev', found))).toEqual([
      'canales/pagos/mobile-android/dev',
      'canales/pagos/mobile-android/qa',
    ]);
    expect(merge(current, 'dev', [])).toEqual({
      'canales/pagos/mobile-android/qa': current['canales/pagos/mobile-android/qa'],
    });
  });
  it('valida lo que publica', () => {
    expect(parseFound(JSON.stringify(found))).toEqual(found);
    expect(() => parseFound(JSON.stringify([{ ...found[0], client_id: 'x' }]))).toThrow('UUID');
    expect(() => parseFound(JSON.stringify([{ ...found[0], squad: 'Pagos' }]))).toThrow('squad');
    expect(() => parseFound('{}')).toThrow('lista');
  });
  it('variable inexistente o inválida', () => {
    expect(parseCurrent(null)).toEqual({});
    expect(() => parseCurrent('[]')).toThrow('objeto');
  });
});
