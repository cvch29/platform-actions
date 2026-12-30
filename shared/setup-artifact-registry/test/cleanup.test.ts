import { describe, expect, it } from 'vitest';

import { isPlatformMavenSettings, isPlatformNpmrc } from '@platform-actions/lib/dependency-config';

import { mavenSettings } from '../src/ecosystems/maven.js';
import { npmrc } from '../src/ecosystems/npm.js';

describe('limpieza de la configuración de la plataforma', () => {
  it('reconoce settings.xml de la plataforma y de GitHub Packages, y nada más', () => {
    expect(isPlatformMavenSettings(mavenSettings({ url: 'http://nx/m/', username: 'u', password: 'p' }))).toBe(true);
    expect(isPlatformMavenSettings('<profile>\n  <id>platform-github</id>\n</profile>')).toBe(true);
    expect(isPlatformMavenSettings('<settings><servers/></settings>')).toBe(false);
  });

  it('reconoce .npmrc del registro y de GitHub Packages', () => {
    expect(isPlatformNpmrc(npmrc('nexus', 'http://nx/repository/npm-group/', 'u', 'p'))).toBe(true);
    expect(isPlatformNpmrc('@cvch29:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=t\n')).toBe(
      true,
    );
    expect(isPlatformNpmrc('save-exact=true\n')).toBe(false);
  });
});
