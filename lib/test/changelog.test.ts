import { describe, expect, it } from 'vitest';

import {
  addedEntries,
  addFixed,
  cutUnreleased,
  insertEmptySection,
  notesFor,
  topVersion,
  unreleasedHasEntries,
} from '../src/changelog.js';

const CL = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '### Added',
  '- nueva api',
  '',
  '## [1.2.0] - 2026-11-01',
  '',
  '### Added',
  '- algo',
  '',
  '## [1.1.0] - 2026-10-01',
  '- viejo',
  '',
].join('\n');

describe('changelog', () => {
  it('topVersion / notesFor', () => {
    expect(topVersion(CL)).toBe('1.2.0');
    expect(notesFor(CL, '1.2.0')).toBe('### Added\n- algo');
    expect(notesFor(CL, '9.9.9')).toBe('');
  });
  it('unreleasedHasEntries', () => {
    expect(unreleasedHasEntries(CL)).toBe(true);
    expect(unreleasedHasEntries(cutUnreleased(CL, '1.3.0', '2026-12-09'))).toBe(false);
  });
  it('cutUnreleased convierte [Unreleased] en la versión', () => {
    const out = cutUnreleased(CL, '1.3.0', '2026-12-09');
    expect(topVersion(out)).toBe('1.3.0');
    expect(notesFor(out, '1.3.0')).toBe('### Added\n- nueva api');
    expect(out).toContain('## [Unreleased]\n\n## [1.3.0] - 2026-12-09');
    expect(() => cutUnreleased('# x', '1.0.0', 'd')).toThrow();
  });
  it('insertEmptySection antes de la primera versión publicada', () => {
    const out = insertEmptySection(CL, '1.2.1', '2026-12-09', ['### Security', '- parche']);
    expect(topVersion(out)).toBe('1.2.1');
    expect(notesFor(out, '1.2.1')).toBe('### Security\n- parche');
    expect(notesFor(out, '1.2.0')).toBe('### Added\n- algo');
  });
  it('addFixed: agrega a ### Fixed existente, la crea si falta, null sin sección', () => {
    const created = addFixed(CL, '1.2.0', ['- bug'])!;
    expect(notesFor(created, '1.2.0')).toBe('### Added\n- algo\n\n### Fixed\n- bug');
    expect(notesFor(addFixed(created, '1.2.0', ['- otro'])!, '1.2.0')).toBe(
      '### Added\n- algo\n\n### Fixed\n- otro\n- bug',
    );
    expect(notesFor(addFixed(CL, '1.1.0', ['- bug'])!, '1.1.0')).toBe('- viejo\n\n### Fixed\n- bug');
    expect(addFixed(CL, '3.0.0', ['- x'])).toBeNull();
  });
  it('addedEntries', () => {
    expect(addedEntries('--- a\n+++ b\n+- uno\n+* dos\n-- quitado\n+texto')).toEqual(['- uno', '* dos']);
  });
});
