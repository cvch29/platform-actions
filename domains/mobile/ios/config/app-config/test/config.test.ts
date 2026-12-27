import { describe, expect, it } from 'vitest';

import { parseCopies, parseVariables, replacePlaceholders, setProjectVersion } from '../src/config.js';

describe('parseVariables', () => {
  it('acepta NOMBRE y PLACEHOLDER=ENV', () => {
    expect(parseVariables('API_URL\n COOKIE = FORGEROCK_COOKIE \n')).toEqual([
      { placeholder: 'API_URL', env: 'API_URL' },
      { placeholder: 'COOKIE', env: 'FORGEROCK_COOKIE' },
    ]);
  });
  it('rechaza formatos inválidos y repetidos', () => {
    expect(() => parseVariables('A=B=C')).toThrow();
    expect(() => parseVariables('1ABC')).toThrow();
    expect(() => parseVariables('A\nA=B')).toThrow(/repetido/);
  });
});

describe('parseCopies', () => {
  it('separa origen y destino', () => {
    expect(parseCopies('a.plist = App/b.plist')).toEqual([{ src: 'a.plist', dest: 'App/b.plist' }]);
    expect(() => parseCopies('sin-destino')).toThrow();
  });
});

describe('replacePlaceholders', () => {
  it('respeta límites de palabra y prioriza el placeholder más largo', () => {
    const src =
      'let a = "FACEPHI_NEW_LICENSE_URL"; let b = "FACEPHI_NEW_LICENSE"; let c = "SET_COOKIE"; let d = "COOKIE"';
    const { text, counts } = replacePlaceholders(src, {
      FACEPHI_NEW_LICENSE: 'lic',
      FACEPHI_NEW_LICENSE_URL: 'https://x',
      COOKIE: 'ck',
    });
    expect(text).toBe('let a = "https://x"; let b = "lic"; let c = "SET_COOKIE"; let d = "ck"');
    expect(counts).toEqual({ FACEPHI_NEW_LICENSE_URL: 1, FACEPHI_NEW_LICENSE: 1, COOKIE: 1 });
  });
  it('no reemplaza dentro de valores ya insertados y conserva $ & | literales', () => {
    const { text } = replacePlaceholders('A B', { A: "B $& $' |&", B: 'b' });
    expect(text).toBe("B $& $' |& b");
  });
});

describe('setProjectVersion', () => {
  it('reemplaza en todas las configuraciones', () => {
    const pbx =
      'MARKETING_VERSION = 1.0;\nCURRENT_PROJECT_VERSION = 1;\nMARKETING_VERSION = "1.0";\nCURRENT_PROJECT_VERSION = 1;';
    const r = setProjectVersion(pbx, '2.3.4', '57');
    expect(r.text).toBe(
      'MARKETING_VERSION = 2.3.4;\nCURRENT_PROJECT_VERSION = 57;\nMARKETING_VERSION = 2.3.4;\nCURRENT_PROJECT_VERSION = 57;',
    );
    expect([r.marketing, r.current]).toEqual([2, 2]);
  });
});
