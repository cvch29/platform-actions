import { expect, it, describe as suite } from 'vitest';

import { CLAIM_KEYS, compliant, describe, desired } from '../src/subject.js';

suite('plantilla del subject OIDC', () => {
  it('cumple solo con las cinco claves en orden', () => {
    expect(compliant(desired())).toBe(true);
    expect(compliant(null)).toBe(false);
    expect(compliant({ use_default: true })).toBe(false);
    expect(compliant({ use_default: false, include_claim_keys: [...CLAIM_KEYS].reverse() })).toBe(false);
    expect(
      compliant({
        use_default: false,
        include_claim_keys: ['repository_owner_id', 'repo_property_unidad', 'environment'],
      }),
    ).toBe(false);
  });
  it('describe la plantilla actual', () => {
    expect(describe({ use_default: true })).toContain('por defecto');
    expect(describe(desired())).toBe(CLAIM_KEYS.join(', '));
  });
});
