import { describe, expect, it } from 'vitest';

import { deploymentRefs } from '../src/environments.js';

describe('deploymentRefs', () => {
  it('dev según estrategia', () => {
    expect(deploymentRefs('dev', 'tbd')).toEqual(['branch:main']);
    expect(deploymentRefs('dev', 'gitflow')).toEqual(['branch:develop']);
  });
  it('release-approval y prod admiten el tag vX.Y.Z', () => {
    expect(deploymentRefs('release-approval', 'tbd')).toContain('tag:v*');
    expect(deploymentRefs('prod', 'gitflow')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('prod-approval', 'tbd')).toEqual(['branch:main', 'tag:v*']);
  });
});
