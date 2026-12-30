import { describe, expect, it } from 'vitest';

import { expandReviewers, formatReviewers, parseReviewers } from '../src/reviewers.js';

describe('reviewers', () => {
  it('parse / format', () => {
    const p = parseReviewers(
      ' qa:1:**/* ;\nseguridad:1:**/*;devsecops:1:.github/**/*, Dockerfile,helm/**/*,!helm/values-dev.yaml\n',
    );
    expect(p).toEqual([
      { team: 'qa', min: 1, patterns: ['**/*'] },
      { team: 'seguridad', min: 1, patterns: ['**/*'] },
      { team: 'devsecops', min: 1, patterns: ['.github/**/*', 'Dockerfile', 'helm/**/*', '!helm/values-dev.yaml'] },
    ]);
    expect(formatReviewers(p)).toBe(
      'qa:1:**/*;seguridad:1:**/*;devsecops:1:.github/**/*,Dockerfile,helm/**/*,!helm/values-dev.yaml',
    );
    expect(parseReviewers('')).toEqual([]);
  });
  it('{vertical}', () => {
    const p = parseReviewers('{vertical}-dev-lt:1:**/*;{vertical}-qa:1:**/*;security-glb:1:**/*');
    expect(expandReviewers(p, 'coe-cloud').map((x) => x.team)).toEqual([
      'coe-cloud-dev-lt',
      'coe-cloud-qa',
      'security-glb',
    ]);
    expect(() => expandReviewers(p, '')).toThrow();
    expect(() => parseReviewers('{unidad}-dev:1:**/*')).toThrow();
  });
  it('rechaza entradas inválidas', () => {
    expect(() => parseReviewers('qa:1')).toThrow();
    expect(() => parseReviewers('qa:11:**/*')).toThrow();
    expect(() => parseReviewers('QA:1:**/*')).toThrow();
    expect(() => parseReviewers('qa:1:**/*;qa:2:src/**')).toThrow();
    expect(() => parseReviewers('qa:1:$(id)')).toThrow();
    expect(() => parseReviewers('qa:1:a:b')).toThrow();
  });
});
