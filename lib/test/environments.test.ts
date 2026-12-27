import { describe, expect, it } from 'vitest';

import { deploymentRefs, FEATURE_REFS } from '../src/environments.js';

describe('deploymentRefs', () => {
  it('dev según estrategia', () => {
    expect(deploymentRefs('dev', 'tbd')).toEqual(['branch:main']);
    expect(deploymentRefs('dev', 'gitflow')).toEqual(['branch:develop']);
  });
  it('mobile admite ramas feat, feature y fix en dev y qa', () => {
    expect(deploymentRefs('dev', 'tbd', 'mobile')).toEqual(['branch:main', ...FEATURE_REFS]);
    expect(deploymentRefs('qa', 'gitflow', 'mobile')).toEqual(expect.arrayContaining(FEATURE_REFS));
    expect(deploymentRefs('qa', 'tbd', 'backend-ms')).not.toContain('branch:feat/*');
    expect(deploymentRefs('prod', 'tbd', 'mobile')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('release-approval', 'tbd', 'mobile')).not.toContain('branch:fix/*');
  });
  it('release-approval y prod admiten el tag vX.Y.Z', () => {
    expect(deploymentRefs('release-approval', 'tbd')).toContain('tag:v*');
    expect(deploymentRefs('prod', 'gitflow')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('prod-approval', 'tbd')).toEqual(['branch:main', 'tag:v*']);
  });
});
