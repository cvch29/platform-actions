import { describe, expect, it } from 'vitest';

import { classifyAzError, MAX_VAULTS, parseKvFile, plan, render, safePath } from '../src/config.js';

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
  it(`máximo ${MAX_VAULTS} Key Vaults`, () => {
    const secrets = Array.from(
      { length: MAX_VAULTS + 1 },
      (_, i) => `  - env: S${i}\n    key: k\n    keyvault:\n      name: kv-ejemplo-${i}\n`,
    ).join('');
    expect(() => plan([{ file: 'x', config: parseKvFile(`secrets:\n${secrets}`, 'x') }], 'calidad')).toThrow(/máximo/);
  });

  it('un secreto puede leerse de otro Key Vault', () => {
    const extra = parseKvFile(
      `secrets:
  - env: SHARED_CA
    key: ca-bundle
    prefix: shared
    keyvault:
      names:
        produccion: kv-ncd-shared-prd
`,
      'secrets-kv/apps/loans.yml',
    );
    const p = plan(
      [
        { file: 'a', config: base },
        { file: 'b', config: extra },
      ],
      'produccion',
    );
    expect(p.vaults).toEqual(['kv-ncd-android-prd', 'kv-ncd-shared-prd']);
    expect(p.secrets.find((s) => s.env === 'SHARED_CA')).toMatchObject({
      vault: 'kv-ncd-shared-prd',
      name: 'shared--ca-bundle',
    });
    expect(() => plan([{ file: 'b', config: extra }], 'calidad')).toThrow(/keyvault no declara names.calidad/);
  });

  it('Key Vault por ambiente y el último archivo gana', () => {
    const p = plan(
      [
        { file: 'a', config: base },
        { file: 'b', config: app },
      ],
      'produccion',
    );
    expect(p.vaults).toEqual(['kv-ncd-android-prd']);
    expect(p.secrets.map((s) => [s.env, s.key])).toEqual([
      ['ANDROID_STORE_FILE', 'android-release-store-file'],
      ['ANDROID_KEY_ALIAS', 'loans-key-alias'],
    ]);
  });

  it('key-vault es el Key Vault por defecto si ningún archivo declara uno', () => {
    expect(plan([{ file: 'a', config: base }], 'calidad', 'kv-ncd-canales-qa').vaults).toEqual(['kv-ncd-canales-qa']);
    expect(plan([{ file: 'a', config: base }], 'produccion', 'kv-ncd-canales-qa').vaults).toEqual([
      'kv-ncd-android-prd',
    ]);
    expect(() => plan([{ file: 'a', config: base }], 'desarrollo', 'mal_nombre')).toThrow(/inválido/);
  });

  it('capas: cada una con su Key Vault, hereda el anterior y gana la más específica', () => {
    const dominio = parseKvFile(
      `keyvault: { names: { desarrollo: kv-ncd-backend-dev }, prefix: backend }
secrets:
  - { env: SONAR_TOKEN, key: sonar-token }
  - { env: DB_PASSWORD, key: db-password }
`,
      'secrets-kv/backend-ms.yml',
    );
    const unidad = parseKvFile(
      `keyvault: { names: { desarrollo: kv-creditos-dev }, prefix: creditos }
secrets:
  - { env: DB_PASSWORD, key: db-password }
  - { env: CORE_API_KEY, key: core-api-key }
`,
      'secrets-kv/creditos.yml',
    );
    const stack = parseKvFile('secrets:\n  - { env: MAVEN_TOKEN, key: maven-token }', 'secrets-kv/creditos/java.yml');
    const appFile = parseKvFile(
      'keyvault: { prefix: ms-loans }\nsecrets:\n  - { env: CORE_API_KEY, key: core-api-key }',
      'secrets-kv/apps/ms-loans.yml',
    );
    const p = plan(
      [
        { file: 'd', config: dominio },
        { file: 'u', config: unidad },
        { file: 's', config: stack },
        { file: 'a', config: appFile },
      ],
      'desarrollo',
    );
    expect(p.vaults).toEqual(['kv-ncd-backend-dev', 'kv-creditos-dev']);
    expect(p.secrets.map((s) => [s.env, `${s.vault}/${s.name}`])).toEqual([
      ['SONAR_TOKEN', 'kv-ncd-backend-dev/backend--sonar-token'],
      ['DB_PASSWORD', 'kv-creditos-dev/creditos--db-password'],
      ['MAVEN_TOKEN', 'kv-creditos-dev/creditos--maven-token'],
      ['CORE_API_KEY', 'kv-creditos-dev/ms-loans--core-api-key'],
    ]);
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
    expect(p.vaults).toEqual(['kv-ncd-mobile-dev']);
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

describe('classifyAzError', () => {
  it('Key Vault inexistente', () => {
    expect(
      classifyAzError(
        "ERROR: HTTPSConnection(host='kv-x.vault.azure.net', port=443): Failed to resolve 'kv-x.vault.azure.net' ([Errno -2] Name or service not known)",
      ),
    ).toBe('vault-missing');
  });
  it('sin permiso', () => {
    expect(
      classifyAzError('ERROR: (Forbidden) Caller is not authorized to perform action on resource. Code: Forbidden'),
    ).toBe('forbidden');
  });
  it('secreto inexistente', () => {
    expect(classifyAzError('ERROR: (SecretNotFound) A secret with (name/id) x was not found in this key vault.')).toBe(
      'secret-missing',
    );
  });
  it('otro error', () => {
    expect(classifyAzError("ERROR: Please run 'az login' to setup account.")).toBe('other');
  });
});
