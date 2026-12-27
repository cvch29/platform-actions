import { describe, expect, it } from 'vitest';

import { changelogBase, destinations, lastReserved, nextBuild, olderThan } from '../src/build-number.js';

describe('changelogBase', () => {
  it('lee ## [N] versionCode', () => {
    expect(
      changelogBase('# Changelog\n\n## [Unreleased]\n\n## [3000037] versionCode\n\n## [1.4.0] - 2026-12-01\n'),
    ).toBe(3000037);
  });
  it('0 sin la línea', () => {
    expect(changelogBase('## [1.4.0] - 2026-12-01\n')).toBe(0);
  });
  it('ignora versiones semver', () => {
    expect(changelogBase('## [1.4.0] versionCode\n')).toBe(0);
  });
});

describe('lastReserved / nextBuild', () => {
  const refs = ['refs/tags/build/3000038', 'refs/tags/build/3000040', 'refs/tags/build/abc', 'refs/tags/v1.0.0'];
  it('toma el mayor en orden numérico', () => {
    expect(lastReserved([...refs, 'refs/tags/build/999'])).toBe(3000040);
  });
  it('sin tags parte de la base del CHANGELOG', () => {
    expect(nextBuild([], 3000037)).toBe(3000038);
  });
  it('con tags continúa desde el último', () => {
    expect(nextBuild(refs, 3000037)).toBe(3000041);
  });
  it('la base gana si es mayor que los tags', () => {
    expect(nextBuild(refs, 5000000)).toBe(5000001);
  });
  it('app nueva sin base ni tags empieza en 1', () => {
    expect(nextBuild([], 0)).toBe(1);
  });
});

describe('destinations', () => {
  it('feat android solo Firebase', () => {
    expect(destinations('feat', 'android')).toEqual(['Firebase App Distribution (Android)']);
  });
  it('feat react-native Firebase y TestFlight', () => {
    expect(destinations('feat', 'react-native')).toEqual(['Firebase App Distribution (Android)', 'TestFlight (iOS)']);
  });
  it('prod ios', () => {
    expect(destinations('prod', 'ios')).toEqual(['TestFlight → App Store (phased release)']);
  });
  it('qa android incluye Firebase y Kobiton', () => {
    expect(destinations('qa', 'android')).toEqual([
      'Google Play · internal',
      'Firebase App Distribution',
      'Kobiton (E2E)',
    ]);
  });
  it('sin contexto vacío', () => {
    expect(destinations('', '')).toEqual([]);
  });
});

describe('olderThan', () => {
  it('solo los build/N menores al reservado, ordenados', () => {
    const refs = [
      'refs/tags/build/12',
      'refs/tags/build/3',
      'refs/tags/build/15',
      'refs/tags/build/x',
      'refs/tags/v1.0.0',
    ];
    expect(olderThan([...refs, 'refs/tags/build/14'], 14)).toEqual([3, 12]);
  });
  it('nunca incluye el propio ni mayores', () => {
    expect(olderThan(['refs/tags/build/20', 'refs/tags/build/21'], 20)).toEqual([]);
  });
});
