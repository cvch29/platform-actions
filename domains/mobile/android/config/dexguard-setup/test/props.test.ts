import { describe, expect, it } from 'vitest';

import { removeProps, upsertProps } from '../src/props.js';

describe('gradle.properties', () => {
  it('reemplaza claves existentes y conserva el resto', () => {
    const before = 'org.gradle.caching=true\nGUARDSQUARE_MAVEN_USERNAME=old\n';
    const after = upsertProps(before, { GUARDSQUARE_MAVEN_USERNAME: 'u', GUARDSQUARE_MAVEN_PASSWORD: 'p\\w' });
    expect(after).toBe('org.gradle.caching=true\nGUARDSQUARE_MAVEN_USERNAME=u\nGUARDSQUARE_MAVEN_PASSWORD=p\\\\w\n');
    expect(removeProps(after, ['GUARDSQUARE_MAVEN_USERNAME', 'GUARDSQUARE_MAVEN_PASSWORD'])).toBe(
      'org.gradle.caching=true\n',
    );
  });
  it('funciona con archivo vacío', () => {
    expect(upsertProps('', { A: '1' })).toBe('A=1\n');
    expect(removeProps('A=1\n', ['A'])).toBe('');
  });
});
