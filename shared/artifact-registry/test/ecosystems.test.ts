import { describe, expect, it } from 'vitest';

import { gradleInit, mergeProperties } from '../src/ecosystems/gradle.js';
import { ECOSYSTEMS } from '../src/ecosystems/index.js';
import { cleanMavenConfig, cleanPom, mavenSettings } from '../src/ecosystems/maven.js';
import { cleanNpmrc, cleanYarnrc, cleanYarnrcYml, npmrc } from '../src/ecosystems/npm.js';
import { cleanRequirements } from '../src/ecosystems/pip.js';
import { registriesJson } from '../src/ecosystems/spm.js';
import type { Ecosystem, Probe } from '../src/ecosystems/types.js';

const probe = (files: string[]): Probe => ({
  has: (f) => files.some((x) => x === f || x.startsWith(`${f}/`)),
  list: (d) => {
    const prefix = d === '.' ? '' : d;
    return [...new Set(files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length).split('/')[0]!))];
  },
});

const detected = (files: string[]) =>
  ECOSYSTEMS.filter((e) => e.detect(probe(files)))
    .map((e) => e.id)
    .join(' ');

const rule = (file: string) => {
  const name = file.split('/').pop()!;
  for (const e of ECOSYSTEMS) {
    const r = e.enforce?.(file, name);
    if (r) return { id: e.id, kind: 'remove' in r ? 'remove' : 'clean' };
  }
  return undefined;
};

describe('detección', () => {
  it('detecta cada ecosistema por sus archivos', () => {
    expect(detected(['pom.xml'])).toBe('maven');
    expect(detected(['android/build.gradle.kts', 'package.json'])).toBe('gradle npm');
    expect(detected(['pyproject.toml'])).toBe('pip');
    expect(detected(['go.mod'])).toBe('go');
    expect(detected(['Package.swift'])).toBe('spm');
  });

  it('detecta SPM en proyectos Xcode sólo si tienen Package.resolved', () => {
    expect(detected(['App.xcodeproj/project.pbxproj'])).toBe('');
    expect(detected(['App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'])).toBe('spm');
    expect(detected(['ios/App.xcworkspace/xcshareddata/swiftpm/Package.resolved', 'package.json'])).toBe('npm spm');
  });
});

describe('enforce', () => {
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

describe('configuración', () => {
  it('genera settings.xml con mirror y escapa credenciales', () => {
    const gh = mavenSettings({
      url: 'https://x/m/',
      username: 'ci',
      password: 'p',
      github: { owner: 'cvch29', username: 'bot', token: 't<1' },
    });
    expect(gh).toContain('<mirrorOf>*,!github</mirrorOf>');
    expect(gh).toContain('<url>https://maven.pkg.github.com/cvch29/*</url>');
    expect(gh).toContain('<password>t&lt;1</password>');
    expect(gh.indexOf('<id>platform</id>\n          <url>')).toBeLessThan(
      gh.indexOf('<id>github</id>\n          <url>'),
    );
    const xml = mavenSettings({ url: 'https://x/m/', username: 'ci', password: 'a<b&c' });
    expect(xml).toContain('<mirrorOf>*</mirrorOf>');
    expect(xml).toContain('a&lt;b&amp;c');
  });

  it('genera el init script de Gradle con y sin enforce', () => {
    const ghInit = gradleInit('https://x/m/', true, 'cvch29');
    expect(ghInit).toContain("def githubUrl = 'https://maven.pkg.github.com/cvch29/*'");
    expect(ghInit).toContain("repo.name != 'githubPackages'");
    expect(gradleInit('https://x/m/', true)).toContain("def githubUrl = ''");
    expect(gradleInit('https://x/m/', true)).toContain('platformArtifacts');
    expect(gradleInit('https://x/m/', true)).toContain('redirigido');
    expect(gradleInit('https://x/m/', false)).not.toContain('redirigido');
    expect(gradleInit('https://x/m/', true)).toContain('repo.allowInsecureProtocol = false');
    expect(gradleInit('http://nx:8081/repository/maven-public/', true)).toContain('repo.allowInsecureProtocol = true');
    expect(mergeProperties('org.gradle.jvmargs=-Xmx2g\na=1\n', { a: '2' })).toBe('org.gradle.jvmargs=-Xmx2g\na=2\n');
  });

  it('genera .npmrc según el proveedor', () => {
    expect(npmrc('jfrog', 'https://jf/api/npm/npm/', 'ci', 'p')).toContain('//jf/api/npm/npm/:_auth=');
    const ghNpm = npmrc('nexus', 'https://nx/repository/npm-group/', 'ci', 'p', {
      owner: 'cvch29',
      username: 'bot',
      token: 'tok',
    });
    expect(ghNpm).toContain('registry=https://nx/repository/npm-group/');
    expect(ghNpm).toContain('@cvch29:registry=https://npm.pkg.github.com/');
    expect(ghNpm).toContain('//npm.pkg.github.com/:_authToken=tok');
    expect(npmrc('nexus', 'https://nx/repository/npm-group/', 'ci', 'p')).not.toContain('npm.pkg.github.com');
    const az = npmrc('azure-artifacts', 'https://pkgs.dev.azure.com/o/_packaging/f/npm/registry/', 'ci', 'p');
    expect(az).toContain('registry=https://pkgs.dev.azure.com/o/_packaging/f/npm/registry/');
    expect(az).toContain(':_password=');
  });

  it('genera registries.json de SwiftPM con auth basic para el host', () => {
    const j = JSON.parse(registriesJson('https://jf.corp/artifactory/api/swift/swift'));
    expect(j.registries['[default]'].url).toBe('https://jf.corp/artifactory/api/swift/swift');
    expect(j.authentication['jf.corp']).toEqual({ type: 'basic' });
    expect(j.version).toBe(1);
  });

  it('cada ecosistema publica su salida', () => {
    const outputs: Record<string, string> = {};
    const env: Record<string, string> = {};
    const files: Record<string, string> = {};
    const hosts: string[] = [];
    const ctx = {
      provider: 'jfrog' as const,
      username: 'ci',
      password: 'p',
      home: '/h',
      enforce: true,
      repository: 'virtual',
      url: (k: 'maven' | 'npm' | 'pip' | 'go' | 'spm', r: string) => `https://jf/${k}/${r}`,
      write: (p: string, c: string) => void (files[p] = c),
      read: (p: string) => files[p] ?? '',
      netrc: (u: string) => void hosts.push(new URL(u).host),
      exportVariable: (n: string, v: string) => void (env[n] = v),
    };
    for (const e of ECOSYSTEMS as Ecosystem[]) {
      const r = e.configure(ctx);
      if (r.output) outputs[r.output[0]] = r.output[1];
    }
    expect(Object.keys(outputs).sort()).toEqual([
      'go-proxy',
      'maven-url',
      'npm-registry',
      'pip-index-url',
      'spm-registry',
    ]);
    expect(env.PLATFORM_SPM_REGISTRY).toBe('https://jf/spm/virtual');
    expect(files['/h/.swiftpm/configuration/registries.json']).toContain('[default]');
    expect(files['/h/.config/pip/pip.conf']).not.toContain('trusted-host');
    expect(files['/h/.gradle/gradle.properties']).toContain('systemProp.org.gradle.internal.http.socketTimeout=120000');
    expect(files['/h/.gradle/gradle.properties']).toContain('systemProp.org.gradle.internal.repository.max.retries=5');
  });

  it('pip confía en el host cuando el registro es http', () => {
    const env: Record<string, string> = {};
    const files: Record<string, string> = {};
    const pipEco = (ECOSYSTEMS as Ecosystem[]).find((e) => e.id === 'pip')!;
    pipEco.configure({
      provider: 'nexus',
      username: 'ci',
      password: 'p',
      home: '/h',
      enforce: true,
      repository: 'pypi-group',
      url: () => 'http://192.168.1.199:8081/repository/pypi-group/simple/',
      write: (p: string, c: string) => void (files[p] = c),
      read: (p: string) => files[p] ?? '',
      netrc: () => undefined,
      exportVariable: (n: string, v: string) => void (env[n] = v),
    });
    expect(files['/h/.config/pip/pip.conf']).toContain('trusted-host = 192.168.1.199');
    expect(env.PIP_TRUSTED_HOST).toBe('192.168.1.199');
  });
});
