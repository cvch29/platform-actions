import { describe, expect, it } from 'vitest';

import {
  detect,
  githubGradleInit,
  githubMavenSettings,
  mergeMavenSettings,
  mergeNpmrc,
  mergeProperties,
} from '../src/github.js';

const gh = { owner: 'cvch29', username: 'bot', token: 't&k' };

const registry = `<?xml version="1.0" encoding="UTF-8"?>
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">
  <servers>
    <server>
      <id>platform</id>
      <username>u</username>
      <password>p</password>
    </server>
  </servers>
  <mirrors>
    <mirror>
      <id>platform</id>
      <mirrorOf>*</mirrorOf>
      <url>https://nx/m/</url>
    </mirror>
  </mirrors>
  <profiles>
    <profile>
      <id>platform</id>
      <repositories>
        <repository>
          <id>platform</id>
          <url>https://nx/m/</url>
        </repository>
      </repositories>
      <pluginRepositories>
        <pluginRepository>
          <id>platform</id>
          <url>https://nx/m/</url>
        </pluginRepository>
      </pluginRepositories>
    </profile>
  </profiles>
  <activeProfiles>
    <activeProfile>platform</activeProfile>
  </activeProfiles>
</settings>
`;

describe('maven', () => {
  it('sin registro: Central + GitHub Packages, sin mirror', () => {
    const r = mergeMavenSettings('', gh);
    expect(r.merged).toBe(false);
    expect(r.text).toBe(githubMavenSettings(gh));
    expect(r.text).not.toContain('<mirror>');
    expect(r.text).toContain('<url>https://maven.pkg.github.com/cvch29/*</url>');
    expect(r.text).toContain('<password>t&amp;k</password>');
    expect(r.text.indexOf('<id>central</id>')).toBeLessThan(r.text.indexOf('<id>github</id>\n          <url>'));
  });

  it('con registro: se suma al perfil platform y excluye github del mirror', () => {
    const r = mergeMavenSettings(registry, gh);
    expect(r.merged).toBe(true);
    expect(r.text).toContain('<mirrorOf>*,!github</mirrorOf>');
    expect(r.text.indexOf('<id>platform</id>\n          <url>')).toBeLessThan(
      r.text.indexOf('<id>github</id>\n          <url>'),
    );
    expect(r.text.indexOf('<id>github</id>\n          <url>')).toBeLessThan(r.text.indexOf('</repositories>'));
    expect(r.text.match(/<id>github<\/id>/g)).toHaveLength(2);
    expect(r.text).toContain('<pluginRepository>\n          <id>platform</id>');
  });

  it('es idempotente', () => {
    const once = mergeMavenSettings(registry, gh).text;
    const twice = mergeMavenSettings(once, { ...gh, token: 'nuevo' }).text;
    expect(twice.match(/<id>github<\/id>/g)).toHaveLength(2);
    expect(twice).toContain('<password>nuevo</password>');
    expect(twice).not.toContain('t&amp;k');
    expect(twice).toContain('<mirrorOf>*,!github</mirrorOf>');
  });
});

describe('gradle y npm', () => {
  it('init script propio con githubPackages', () => {
    const init = githubGradleInit('cvch29');
    expect(init).toContain("def githubUrl = 'https://maven.pkg.github.com/cvch29/*'");
    expect(init).toContain("repo.name = 'githubPackages'");
    expect(init).toContain('pluginManagement');
  });

  it('suma las credenciales sin tocar las del registro', () => {
    const props = mergeProperties('platformArtifactsUsername=u\nplatformGithubPackagesToken=viejo\n', {
      platformGithubPackagesUsername: 'bot',
      platformGithubPackagesToken: 't&k',
    });
    expect(props).toBe(
      'platformArtifactsUsername=u\nplatformGithubPackagesUsername=bot\nplatformGithubPackagesToken=t&k\n',
    );
  });

  it('npm: agrega el scope del owner y conserva el registry', () => {
    const cur =
      'registry=https://nx/repository/npm-group/\n//nx/repository/npm-group/:_auth=x\n//npm.pkg.github.com/:_authToken=viejo\n';
    expect(mergeNpmrc(cur, gh)).toBe(
      'registry=https://nx/repository/npm-group/\n//nx/repository/npm-group/:_auth=x\n@cvch29:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=t&k\n',
    );
    expect(mergeNpmrc('', gh)).toBe(
      '@cvch29:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=t&k\n',
    );
  });

  it('detecta los ecosistemas', () => {
    const files = new Set(['package.json', 'android/build.gradle']);
    expect(detect((f) => files.has(f))).toEqual(['gradle', 'npm']);
    expect(detect((f) => f === 'pom.xml')).toEqual(['maven']);
    expect(detect(() => false)).toEqual([]);
  });
});
