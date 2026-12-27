import { describe, expect, it } from 'vitest';

import { parseKvFile, plan, render, safePath } from '../src/config.js';

const base = parseKvFile(
  `apiVersion: platform/v1
type: mobile-android
keyvault:
  names:
    desarrollo: kv-ncd-android-dev
    produccion: kv-ncd-android-prd
secrets:
  - env: ANDROID_KEY_ALIAS
    key: android-release-key-alias
  - env: ANDROID_STORE_FILE
    key: android-release-store-file
    output: { type: file, filename: config/signedkey.jks, decoding: base64 }
`,
  'secrets-kv/mobile-android.yml',
);
const app = parseKvFile(
  `secrets:
  - env: ANDROID_KEY_ALIAS
    key: loans-key-alias
`,
  'secrets-kv/apps/loans.yml',
);

describe('load-secrets-kv', () => {
  it('Key Vault por ambiente y el último archivo gana', () => {
    const p = plan(
      [
        { file: 'a', config: base },
        { file: 'b', config: app },
      ],
      'produccion',
    );
    expect(p.vault).toBe('kv-ncd-android-prd');
    expect(p.secrets.map((s) => [s.env, s.key])).toEqual([
      ['ANDROID_KEY_ALIAS', 'loans-key-alias'],
      ['ANDROID_STORE_FILE', 'android-release-store-file'],
    ]);
  });

  it('el Key Vault de la unidad reemplaza al de los archivos', () => {
    expect(plan([{ file: 'a', config: base }], 'calidad', 'kv-ncd-canales-qa').vault).toBe('kv-ncd-canales-qa');
    expect(() => plan([{ file: 'a', config: base }], 'desarrollo', 'mal_nombre')).toThrow(/inválido/);
  });

  it('falla sin Key Vault para el ambiente o con nombres inválidos', () => {
    expect(() => plan([{ file: 'a', config: base }], 'calidad')).toThrow(/keyvault/);
    const bad = (y: string) => () => plan([{ file: 'x', config: parseKvFile(y, 'x') }], 'desarrollo');
    expect(bad('keyvault: { name: kv-ok-1 }\nsecrets:\n  - { env: A, key: con_guion_bajo }')).toThrow(/Key Vault/);
    expect(bad('keyvault: { name: kv-ok-1 }\nsecrets:\n  - { env: GITHUB_TOKEN, key: x }')).toThrow(/reservado/);
    expect(bad('keyvault: { name: kv-ok-1 }\nsecrets:\n  - { env: A, key: x, output: { type: file } }')).toThrow(
      /filename/,
    );
    expect(bad('keyvault: { name: x }\nsecrets: []')).toThrow(/inválido/);
  });

  it('prefix: por archivo, por secreto y sin prefijo', () => {
    const shared = parseKvFile(
      `keyvault:
  names: { desarrollo: kv-ncd-mobile-dev }
  prefix: android
secrets:
  - { env: FACEPHI_USER, key: facephi-user }
  - { env: FIREBASE_PROJECT_ID, key: project-id, prefix: firebase }
  - { env: COMMON, key: common-key, prefix: '' }
`,
      'a',
    );
    const loans = parseKvFile(
      'keyvault: { prefix: android--loans }\nsecrets:\n  - { env: APP_KEY, key: app-key }',
      'b',
    );
    const p = plan(
      [
        { file: 'a', config: shared },
        { file: 'b', config: loans },
      ],
      'desarrollo',
    );
    expect(p.vault).toBe('kv-ncd-mobile-dev');
    expect(p.secrets.map((s) => [s.env, s.name])).toEqual([
      ['FACEPHI_USER', 'android--facephi-user'],
      ['FIREBASE_PROJECT_ID', 'firebase--project-id'],
      ['COMMON', 'common-key'],
      ['APP_KEY', 'android--loans--app-key'],
    ]);
    const bad = (y: string) => () => plan([{ file: 'x', config: parseKvFile(y, 'x') }], 'desarrollo');
    expect(bad('keyvault: { name: kv-ok-1, prefix: "-mal" }\nsecrets: []')).toThrow(/prefix/);
    expect(bad('keyvault: { name: kv-ok-1 }\nsecrets:\n  - { env: A, key: a--b }')).toThrow(/--/);
    expect(bad('keyvault: { name: kv-ok-1, prefix: a---b }\nsecrets: []')).toThrow(/prefix/);
    expect(
      bad(`keyvault: { name: kv-ok-1, prefix: ${'p'.repeat(120)} }\nsecrets:\n  - { env: A, key: clave-larga }`),
    ).toThrow(/127/);
  });

  it('render: base64, quoted y archivo', () => {
    expect(render(Buffer.from('hola').toString('base64'), { decoding: 'base64' })).toBe('hola');
    expect(render('a"b', { quoted: true })).toBe('"a\\"b"');
    expect(render('AAEC', { type: 'file', decoding: 'base64' })).toEqual(Buffer.from([0, 1, 2]));
  });

  it('safePath no permite salir del workspace', () => {
    expect(safePath('/w', 'android', '../dexguard/lib/license.txt')).toBe('/w/dexguard/lib/license.txt');
    expect(() => safePath('/w', '.', '../fuera.txt')).toThrow(/fuera/);
    expect(() => safePath('/w', '.', '/etc/passwd')).toThrow(/fuera/);
  });
});
