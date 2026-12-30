import { expect, it, describe as suite } from 'vitest';

import { claimKeys, compliant, describe, desired } from '../src/subject.js';

suite('plantilla del subject OIDC', () => {
  it('usa cp_squad o cp_team según el repo', () => {
    expect(claimKeys('squad')).toEqual([
      'repository_owner_id',
      'repo_property_cp_vertical',
      'repo_property_cp_squad',
      'repo_property_cp_technology',
      'environment',
    ]);
    expect(claimKeys('team')[2]).toBe('repo_property_cp_team');
  });
  it('cumple solo con las cinco claves en orden y del grupo correcto', () => {
    expect(compliant(desired('squad'), 'squad')).toBe(true);
    expect(compliant(desired('squad'), 'team')).toBe(false);
    expect(compliant(null, 'squad')).toBe(false);
    expect(compliant({ use_default: true }, 'squad')).toBe(false);
    expect(compliant({ use_default: false, include_claim_keys: [...claimKeys('team')].reverse() }, 'team')).toBe(false);
    expect(
      compliant(
        { use_default: false, include_claim_keys: ['repository_owner_id', 'repo_property_tribu', 'environment'] },
        'squad',
      ),
    ).toBe(false);
  });
  it('describe la plantilla actual', () => {
    expect(describe({ use_default: true })).toContain('por defecto');
    expect(describe(desired('team'))).toBe(claimKeys('team').join(', '));
  });
});
