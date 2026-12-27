import { describe, expect, it } from 'vitest';

import { destinations, lastReserved, nextBuild, olderThan } from '../src/build-number.js';

describe('lastReserved / nextBuild', () => {
  const refs = ['refs/tags/build/3000038', 'refs/tags/build/3000040', 'refs/tags/build/abc', 'refs/tags/v1.0.0'];
  it('toma el mayor en orden numérico', () => {
    expect(lastReserved([...refs, 'refs/tags/build/999'])).toBe(3000040);
  });
  it('continúa desde el último tag', () => {
    expect(nextBuild(refs)).toBe(3000041);
  });
  it('tag inicial sembrado a mano', () => {
    expect(nextBuild(['refs/tags/build/1571890'])).toBe(1571891);
  });
  it('app nueva sin tags empieza en 1', () => {
    expect(nextBuild([])).toBe(1);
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
