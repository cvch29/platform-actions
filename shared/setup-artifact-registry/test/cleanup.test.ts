import { describe, expect, it } from 'vitest';

import { isPlatformMavenSettings, isPlatformNpmrc, stripPlatformProperties } from '../src/cleanup.js';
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

  it('quita las credenciales del registro y de GitHub Packages de gradle.properties', () => {
    const old =
      'org.gradle.jvmargs=-Xmx2g\nplatformArtifactsUsername=u\nplatformArtifactsPassword=p\nplatformGithubPackagesUsername=b\nplatformGithubPackagesToken=t\n';
    expect(stripPlatformProperties(old)).toBe('org.gradle.jvmargs=-Xmx2g\n');
    expect(stripPlatformProperties('platformArtifactsUsername=u\n')).toBe('');
  });
});
