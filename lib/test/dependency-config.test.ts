import { describe, expect, it } from 'vitest';

import {
  cleanMavenConfig,
  cleanNpmrc,
  cleanPom,
  cleanRequirements,
  cleanYarnrc,
  cleanYarnrcYml,
  detectEcosystems,
  ECOSYSTEM_IDS,
  pomGithubRepoIds,
  repoRule,
  stripPlatformProperties,
  type Probe,
} from '../src/dependency-config.js';

const probe = (files: string[]): Probe => ({
  has: (f) => files.some((x) => x === f || x.startsWith(`${f}/`)),
  list: (d) => {
    const prefix = d === '.' ? '' : d;
    return [...new Set(files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length).split('/')[0]!))];
  },
});

const rule = (file: string) => {
  for (const id of ECOSYSTEM_IDS) {
    const r = repoRule([id], file);
    if (r) return { id, kind: 'remove' in r ? 'remove' : 'clean' };
  }
  return undefined;
};

describe('detección', () => {
  it('detecta cada ecosistema por sus archivos', () => {
    expect(detectEcosystems(probe(['pom.xml']))).toEqual(['maven']);
    expect(detectEcosystems(probe(['android/build.gradle.kts', 'package.json']))).toEqual(['gradle', 'npm']);
    expect(detectEcosystems(probe(['ios/App.xcworkspace/xcshareddata/swiftpm/Package.resolved']))).toEqual(['spm']);
  });
});

describe('limpieza del repo', () => {
  it('asigna cada archivo a la regla correcta', () => {
    expect(rule('settings.xml')).toEqual({ id: 'maven', kind: 'remove' });
    expect(rule('.mvn/custom-settings.xml')).toEqual({ id: 'maven', kind: 'remove' });
    expect(rule('svc/pom.xml')).toEqual({ id: 'maven', kind: 'clean' });
    expect(rule('.mvn/maven.config')).toEqual({ id: 'maven', kind: 'clean' });
    expect(rule('web/.npmrc')).toEqual({ id: 'npm', kind: 'clean' });
    expect(rule('requirements-dev.txt')).toEqual({ id: 'pip', kind: 'clean' });
    expect(rule('.swiftpm/configuration/registries.json')).toEqual({ id: 'spm', kind: 'remove' });
    expect(rule('App.xcworkspace/xcshareddata/swiftpm/configuration/mirrors.json')).toEqual({
      id: 'spm',
      kind: 'remove',
    });
    expect(rule('src/settings.xml')).toBeUndefined();
    expect(rule('App.xcworkspace/xcshareddata/swiftpm/Package.resolved')).toBeUndefined();
  });

  it('limpia pom.xml', () => {
    const pom = `<project>\n  <repositories>\n    <repository><id>x</id></repository>\n  </repositories>\n  <distributionManagement/>\n  <properties>\n    <altDeploymentRepository>x::default::http://x</altDeploymentRepository>\n    <java.version>21</java.version>\n  </properties>\n</project>\n`;
    const r = cleanPom(pom);
    expect(r.removed).toEqual(['<repositories>', '<distributionManagement>', '<altDeploymentRepository>']);
    expect(r.text).toContain('<java.version>21</java.version>');
    expect(r.text).not.toContain('repositor');
  });

  it('limpia el pom.xml con bloques marcados por comentarios y líneas vacías', () => {
    const pom = `<project>\n  <!-- DEVOPS -->\n  <repositories>\n    <repository>\n      <id>gh</id>\n      <url>https://maven.pkg.github.com/o/r</url>\n    </repository>\n  </repositories>\n  <pluginRepositories>\n\n    <pluginRepository>\n      <id>gh</id>\n    </pluginRepository>\n  </pluginRepositories>\n  <!-- DEVOPS -->\n</project>\n`;
    const r = cleanPom(pom);
    expect(r.removed).toEqual(['<repositories>', '<pluginRepositories>']);
    expect(r.text).not.toMatch(/repositor|maven\.pkg/i);
  });

  it('limpia maven.config, .npmrc, .yarnrc y requirements', () => {
    expect(cleanMavenConfig('-T 1C -s .mvn/s.xml --settings=x.xml\n').text).toBe('-T 1C\n');
    const npm = cleanNpmrc('registry=https://x\n//x/:_authToken=t\nfund=false\n');
    expect(npm.text).toBe('fund=false\n');
    expect(npm.removed).toEqual(['registry', '//<host>:<auth>']);
    expect(cleanYarnrc('registry "https://x"\nnetwork-timeout 1\n').text).toBe('network-timeout 1\n');
    const yml = cleanYarnrcYml('nodeLinker: node-modules\nnpmScopes:\n  corp:\n    npmRegistryServer: x\n');
    expect(yml.removed).toEqual(['npmScopes']);
    expect(yml.text).toContain('nodeLinker');
    const req = cleanRequirements('--index-url https://x/simple\n--extra-index-url https://y\nrequests==2.32.0\n');
    expect(req.text).toBe('requests==2.32.0\n');
  });
});

describe('limpieza del home', () => {
  it('quita las credenciales del registro y de GitHub Packages de gradle.properties', () => {
    const old =
      'org.gradle.jvmargs=-Xmx2g\nplatformArtifactsUsername=u\nplatformArtifactsPassword=p\nplatformGithubPackagesUsername=b\nplatformGithubPackagesToken=t\n';
    expect(stripPlatformProperties(old)).toBe('org.gradle.jvmargs=-Xmx2g\n');
    expect(stripPlatformProperties('platformArtifactsUsername=u\n')).toBe('');
  });
});

describe('pomGithubRepoIds', () => {
  it('solo toma los ids con URL de GitHub Packages', () => {
    const pom = `<project><repositories>
      <repository><id>gh-mibanco-repo-interno</id><url>https://maven.pkg.github.com/mbo-sdlc/mibanco-repo-interno-packages</url></repository>
      <repository><id>otro</id><url>https://repo.example.com/m2</url></repository>
      <repository><id>github</id><url>https://maven.pkg.github.com/o/*</url></repository>
    </repositories></project>`;
    expect(pomGithubRepoIds(pom)).toEqual(['gh-mibanco-repo-interno']);
    expect(pomGithubRepoIds('<project/>')).toEqual([]);
  });
});
