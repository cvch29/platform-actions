import { describe, expect, it } from 'vitest';

import { mavenSettings } from '../src/ecosystems/maven.js';
import { npmrc } from '../src/ecosystems/npm.js';
import {
  githubGradleInit,
  githubGradleProperties,
  githubMavenSettings,
  githubNpmrc,
  isPlatformMavenSettings,
  isPlatformNpmrc,
  stripPlatformProperties,
} from '../src/public.js';

const gh = { owner: 'cvch29', username: 'bot', token: 't&k' };

describe('provider none', () => {
  it('maven: solo GitHub Packages, sin mirror', () => {
    const xml = githubMavenSettings(gh);
    expect(xml).not.toContain('<mirror>');
    expect(xml).toContain('<url>https://maven.pkg.github.com/cvch29/*</url>');
    expect(xml).toContain('<password>t&amp;k</password>');
    expect(xml.indexOf('<id>central</id>')).toBeLessThan(xml.indexOf('<id>github</id>\n          <url>'));
    expect(isPlatformMavenSettings(xml)).toBe(true);
  });

  it('reconoce la configuración que dejó la plataforma y nada más', () => {
    expect(isPlatformMavenSettings(mavenSettings({ url: 'http://nx/m/', username: 'u', password: 'p' }))).toBe(true);
    expect(isPlatformMavenSettings('<settings><servers/></settings>')).toBe(false);
    expect(isPlatformNpmrc(npmrc('nexus', 'http://nx/repository/npm-group/', 'u', 'p'))).toBe(true);
    expect(isPlatformNpmrc(githubNpmrc(gh))).toBe(true);
    expect(isPlatformNpmrc('save-exact=true\n')).toBe(false);
  });

  it('gradle: init con githubPackages y credenciales sin las del registro', () => {
    expect(githubGradleInit('cvch29')).toContain("def githubUrl = 'https://maven.pkg.github.com/cvch29/*'");
    const old = 'org.gradle.jvmargs=-Xmx2g\nplatformArtifactsUsername=u\nplatformArtifactsPassword=p\n';
    expect(stripPlatformProperties(old)).toBe('org.gradle.jvmargs=-Xmx2g\n');
    const props = githubGradleProperties(old, gh);
    expect(props).toContain('platformGithubPackagesToken=t&k');
    expect(props).not.toContain('platformArtifactsPassword');
  });

  it('npm: solo el scope del owner', () => {
    expect(githubNpmrc(gh)).toBe(
      '@cvch29:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=t&k\n',
    );
  });
});
