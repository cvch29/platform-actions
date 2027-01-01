import { describe, expect, it } from 'vitest';

import { deploymentRefs, FEATURE_REFS } from '../src/environments.js';

describe('deploymentRefs', () => {
  it('dev solo desde main', () => {
    expect(deploymentRefs('dev')).toEqual(['branch:main']);
  });
  it('qa sin develop ni hotfix', () => {
    expect(deploymentRefs('qa')).toEqual(['branch:main', 'branch:release/*', 'tag:v*']);
  });
  it('mobile admite ramas feat, feature y fix en dev y qa', () => {
    expect(deploymentRefs('dev', 'mobile')).toEqual(['branch:main', ...FEATURE_REFS]);
    expect(deploymentRefs('qa', 'mobile')).toEqual(expect.arrayContaining(FEATURE_REFS));
    expect(deploymentRefs('qa', 'backend-ms')).not.toContain('branch:feat/*');
    expect(deploymentRefs('prod', 'mobile')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('release-approval', 'mobile')).not.toContain('branch:fix/*');
  });
  it('release-approval y prod admiten el tag vX.Y.Z', () => {
    expect(deploymentRefs('release-approval')).toEqual(['branch:release/*', 'tag:v*']);
    expect(deploymentRefs('prod')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('prod-approval')).toEqual(['branch:main', 'tag:v*']);
    expect(deploymentRefs('security-approval')).toEqual(['branch:release/*', 'tag:v*']);
  });
});
