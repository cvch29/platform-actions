import { describe, expect, it } from 'vitest';

import { pomGithubRepoIds } from '@platform-actions/lib/dependency-config';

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

  it('sin registro: el comodín también resuelve plugins y sus dependencias', () => {
    const r = mergeMavenSettings('', gh);
    expect(r.text).toContain(
      '<pluginRepository>\n          <id>github</id>\n          <url>https://maven.pkg.github.com/cvch29/*</url>',
    );
    expect(r.text.indexOf('<pluginRepository>\n          <id>central</id>')).toBeLessThan(
      r.text.indexOf('<pluginRepository>\n          <id>github</id>'),
    );
  });

  it('con registro sin pluginRepositories: los crea con el comodín', () => {
    const noPlugins = registry.replace(/\n\s*<pluginRepositories>[\s\S]*?<\/pluginRepositories>/, '');
    const r = mergeMavenSettings(noPlugins, gh);
    expect(r.text).toMatch(/<\/repositories>\n\s*<pluginRepositories>\n\s*<pluginRepository>\n\s*<id>github<\/id>/);
    expect(mergeMavenSettings(r.text, gh).text.match(/<pluginRepositories>/g)).toHaveLength(1);
  });

  it('con registro: se suma al perfil platform y excluye github del mirror', () => {
    const r = mergeMavenSettings(registry, gh);
    expect(r.merged).toBe(true);
    expect(r.text).toContain('<mirrorOf>*,!github</mirrorOf>');
    expect(r.text.indexOf('<id>platform</id>\n          <url>')).toBeLessThan(
      r.text.indexOf('<id>github</id>\n          <url>'),
    );
    expect(r.text.indexOf('<id>github</id>\n          <url>')).toBeLessThan(r.text.indexOf('</repositories>'));
    expect(r.text.match(/<id>github<\/id>/g)).toHaveLength(3);
    expect(r.text).toContain('<pluginRepository>\n          <id>platform</id>');
    expect(r.text.indexOf('<pluginRepository>\n          <id>platform</id>')).toBeLessThan(
      r.text.indexOf('<pluginRepository>\n          <id>github</id>'),
    );
  });

  it('es idempotente', () => {
    const once = mergeMavenSettings(registry, gh).text;
    const twice = mergeMavenSettings(once, { ...gh, token: 'nuevo' }).text;
    expect(twice.match(/<id>github<\/id>/g)).toHaveLength(3);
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

describe('repos de GitHub Packages declarados en el pom', () => {
  const pom = `<project>
  <repositories>
    <repository>
      <id>gh-mibanco-repo-interno</id>
      <url>https://maven.pkg.github.com/mbo-sdlc/mibanco-repo-interno-packages</url>
    </repository>
    <repository><id>otro</id><url>https://repo.example.com/m2</url></repository>
  </repositories>
  <pluginRepositories>
    <pluginRepository>
      <id>gh-mibanco-repo-interno</id>
      <url>https://maven.pkg.github.com/mbo-sdlc/mibanco-repo-interno-packages</url>
    </pluginRepository>
  </pluginRepositories>
  <distributionManagement>
    <snapshotRepository><id>gh-snap</id><url>https://maven.pkg.github.com/o/r</url></snapshotRepository>
  </distributionManagement>
</project>`;

  it('solo toma los ids con URL de GitHub Packages', () => {
    expect(pomGithubRepoIds(pom)).toEqual(['gh-mibanco-repo-interno', 'gh-snap']);
    expect(pomGithubRepoIds('<project/>')).toEqual([]);
  });

  it('redirige esos ids al comodín con un mirror que usa las credenciales de github', () => {
    const r = mergeMavenSettings('', { ...gh, mirrorIds: ['gh-mibanco-repo-interno'] });
    expect(r.text).toContain(
      '<mirrors>\n    <mirror>\n      <id>github</id>\n      <mirrorOf>gh-mibanco-repo-interno</mirrorOf>\n      <url>https://maven.pkg.github.com/cvch29/*</url>',
    );
    expect(r.text.match(/<server>/g)).toHaveLength(1);
    expect(r.text).toContain(
      '<snapshots><enabled>true</enabled></snapshots>\n        </repository>\n      </repositories>',
    );
    expect(mergeMavenSettings('', gh).text).not.toContain('<mirrors>');
  });

  it('con registro: agrega el mirror, excluye los ids del mirror de Nexus y es idempotente', () => {
    const ids = { ...gh, mirrorIds: ['gh-mibanco-repo-interno'] };
    const once = mergeMavenSettings(registry, ids).text;
    expect(once).toContain('<mirrorOf>*,!github,!gh-mibanco-repo-interno</mirrorOf>');
    expect(once).toContain('<mirror>\n      <id>github</id>\n      <mirrorOf>gh-mibanco-repo-interno</mirrorOf>');
    const twice = mergeMavenSettings(once, { ...ids, token: 'nuevo' }).text;
    expect(twice.match(/<mirror>\s*<id>github<\/id>/g)).toHaveLength(1);
    expect(twice.match(/<mirrors>/g)).toHaveLength(1);
    expect(twice).toContain('<mirrorOf>*,!github,!gh-mibanco-repo-interno</mirrorOf>');
    expect(twice).not.toContain('t&amp;k');
    expect(twice).toContain('<id>platform</id>\n      <username>u</username>');
  });

  it('con registro sin mirrors: crea el bloque', () => {
    const noMirrors = registry.replace(/\n\s*<mirrors>[\s\S]*?<\/mirrors>/, '');
    const r = mergeMavenSettings(noMirrors, { ...gh, mirrorIds: ['gh-x'] }).text;
    expect(r).toMatch(/<\/servers>\n\s*<mirrors>\n\s*<mirror>\n\s*<id>github<\/id>\n\s*<mirrorOf>gh-x<\/mirrorOf>/);
  });
});
