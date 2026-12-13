import { describe, expect, it } from 'vitest';

import { actionsOf, nextVersion, releaseNotes, relevantSubjects } from '../src/notes.js';

describe('js-actions-publish', () => {
  it('actionsOf agrupa por action', () => {
    expect(
      actionsOf([
        'shared/release-tag/dist/index.mjs',
        'shared/release-tag/dist/x.map',
        'self-service/authorize/dist/index.mjs',
      ]),
    ).toEqual(['self-service/authorize', 'shared/release-tag']);
  });

  it('nextVersion: inicial sin tags; bump convencional con tags', () => {
    expect(nextVersion([], 'feat: x', '3.0.0')).toEqual({ previous: null, next: '3.0.0' });
    expect(nextVersion(['v3.0.0', 'v3.1.0', 'v3.1.0-rc.1', 'otro'], 'fix: a\nfeat(x): b', '3.0.0')).toEqual({
      previous: 'v3.1.0',
      next: '3.2.0',
    });
    expect(nextVersion(['v3.1.0'], 'fix: a', '3.0.0').next).toBe('3.1.1');
  });

  it('notas sin los commits de la automatización', () => {
    const subjects = relevantSubjects(['feat(authorize): roles\n\ncuerpo', 'build(dist): recompila 1 action(s)', '']);
    expect(subjects).toEqual(['feat(authorize): roles']);
    const notes = releaseNotes({ actions: ['self-service/authorize'], subjects, previous: 'v3.0.0', compareUrl: 'u' });
    expect(notes).toContain('- `self-service/authorize`');
    expect(notes).toContain('### Cambios desde v3.0.0');
    expect(releaseNotes({ actions: [], subjects: [], previous: null })).toBe(
      'Sin cambios de código desde la versión anterior.',
    );
  });
});
