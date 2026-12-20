import { readFile } from 'node:fs/promises';

import lint from '@commitlint/lint';
import { describe, expect, it } from 'vitest';

import { conventionalParser, PLATFORM_CONFIG, REPO_CONFIG, resolveRules } from '../src/config.js';

const REPO = `extends:
  - "@commitlint/config-conventional"
rules:
  header-max-length: [2, always, 100]
  type-enum:
    - 2
    - always
    - [feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert]
`;

describe('commit-lint', () => {
  it('combina config-conventional con las reglas del repo', () => {
    const { rules } = resolveRules(REPO);
    expect(rules['type-enum']).toEqual([
      2,
      'always',
      ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'],
    ]);
    expect(rules['subject-empty']).toEqual([2, 'never']);
  });

  it('rechaza extends que no van empaquetados', () => {
    expect(() => resolveRules('extends: ["@acme/commitlint"]')).toThrow('extends no soportado');
  });

  it('lint con el parser de Conventional Commits', async () => {
    const { rules } = resolveRules(REPO);
    const parser = await conventionalParser();
    const ok = await lint('feat(api): agrega endpoint de pedidos', rules, { parserOpts: parser });
    expect(ok.valid).toBe(true);
    const bad = await lint('Update stuff', rules, { parserOpts: parser });
    expect(bad.valid).toBe(false);
    expect(bad.errors.map((e) => e.name)).toContain('type-empty');
    expect((await lint('Merge branch main', rules, { parserOpts: parser })).valid).toBe(true);
  });

  it('usa la configuración de plataforma de la action', async () => {
    const { rules } = resolveRules(await readFile(PLATFORM_CONFIG, 'utf8'));
    expect(rules['header-max-length']).toEqual([2, 'always', 100]);
    expect(rules['subject-empty']).toEqual([2, 'never']);
  });

  it('detecta configuraciones del repo que se ignoran', () => {
    for (const f of ['.commitlintrc', '.commitlintrc.yml', '.commitlintrc.json', 'commitlint.config.js'])
      expect(REPO_CONFIG.test(f)).toBe(true);
    for (const f of ['commitlint.yml', 'README.md', '.commitlintrc.bak']) expect(REPO_CONFIG.test(f)).toBe(false);
  });
});
