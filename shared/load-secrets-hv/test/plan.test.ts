import { describe, expect, it } from 'vitest';

import { parseHvFile, plan, table } from '../src/plan.js';

const base = parseHvFile(
  `apiVersion: platform/v1
type: backend-ms
vault:
  path: apps/backend
secrets:
  - env: SONAR_TOKEN
    key: sonar_token
  - env: GOPRIVATE_TOKEN
    key: go_private_token
`,
  'secrets-hv/backend-ms.yml',
);
const layer = parseHvFile(
  `vault:
  path: apps/java
secrets:
  - env: SONAR_TOKEN
    key: sonar_token_java
`,
  'secrets-hv/backend-ms-u-java.yml',
);
const app = parseHvFile(
  `secrets:
  - env: DB_PASSWORD
    key: db_password
  - env: CA_BUNDLE
    key: ca_bundle
    path: shared/certs
    output: { type: file, filename: certs/ca.pem, decoding: base64 }
`,
  'secrets-hv/apps/ms-a.yml',
);

describe('plan', () => {
  it('cada capa usa su path, la siguiente lo hereda y gana la más específica', () => {
    const groups = plan([
      { file: 'a', config: base },
      { file: 'b', config: layer },
      { file: 'c', config: app },
    ]);
    expect(groups.map((g) => [g.path, g.secrets.map((s) => s.key)])).toEqual([
      ['apps/backend', ['go_private_token']],
      ['apps/java', ['sonar_token_java', 'db_password']],
      ['shared/certs', ['ca_bundle']],
    ]);
    expect(groups[2]?.secrets[0]).toEqual({
      env: 'CA_BUNDLE',
      key: 'ca_bundle',
      output: { type: 'file', filename: 'certs/ca.pem', decoding: 'base64' },
    });
  });

  it('falla si ningún archivo declara path', () => {
    expect(() => plan([{ file: 'c', config: parseHvFile('secrets:\n  - env: A\n    key: a\n', 'c') }])).toThrow(
      /ningún archivo declara vault.path/,
    );
  });

  it('rechaza paths con ..', () => {
    expect(() => plan([{ file: 'x', config: parseHvFile('vault:\n  path: apps/../root\n', 'x') }])).toThrow(/inválido/);
  });

  it('rechaza env reservados y output inválido', () => {
    expect(() =>
      plan([{ file: 'x', config: parseHvFile('vault:\n  path: a\nsecrets:\n  - env: PATH\n    key: k\n', 'x') }]),
    ).toThrow(/reservado/);
    expect(() =>
      plan([
        {
          file: 'x',
          config: parseHvFile('vault:\n  path: a\nsecrets:\n  - env: A\n    key: k\n    output: { type: file }\n', 'x'),
        },
      ]),
    ).toThrow(/filename/);
  });

  it('no limita la cantidad de paths', () => {
    const secrets = Array.from({ length: 10 }, (_, i) => `  - env: S${i}\n    key: k\n    path: p${i}\n`).join('');
    expect(plan([{ file: 'x', config: parseHvFile(`secrets:\n${secrets}`, 'x') }])).toHaveLength(10);
  });
});

describe('table', () => {
  it('alinea la columna Path', () => {
    expect(
      table([
        ['apps/backend', 'A, B'],
        ['x', 'C'],
      ]),
    ).toEqual(['  Path          Variables', '  apps/backend  A, B', '  x             C']);
  });
});
