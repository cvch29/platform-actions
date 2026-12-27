import { describe, expect, it } from 'vitest';

import { parseOptions } from '../src/options.js';

describe('parseOptions', () => {
  it('conserva comas, dos puntos e iguales en el valor', () => {
    const o = parseOptions(`
      CODE_SIGN_IDENTITY=Apple Distribution: Example, S.A. (ABCDE12345)
      OTHER_CODE_SIGN_FLAGS=--keychain=/tmp/a.keychain-db
      CODE_SIGN_IDENTITY[sdk=iphoneos*]=Apple Distribution
    `);
    expect(o.CODE_SIGN_IDENTITY).toBe('Apple Distribution: Example, S.A. (ABCDE12345)');
    expect(o.OTHER_CODE_SIGN_FLAGS).toBe('--keychain=/tmp/a.keychain-db');
    expect(o['CODE_SIGN_IDENTITY[sdk=iphoneos*]']).toBe('Apple Distribution');
  });
  it('rechaza claves inválidas, repetidas o vacías', () => {
    expect(() => parseOptions('mal clave=1')).toThrow();
    expect(() => parseOptions('A=1\nA=2')).toThrow(/repetido/);
    expect(() => parseOptions('SIN_IGUAL')).toThrow();
    expect(() => parseOptions('  ')).toThrow(/vacío/);
  });
});
