import lint from '@commitlint/lint';
import { describe, expect, it } from 'vitest';

import { conventionalParser, resolveRules } from '../src/config.js';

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
});
