import { describe, expect, it } from 'vitest';

import type { Probe } from '@platform-actions/lib/dependency-config';

import { gradleInit, mergeProperties } from '../src/ecosystems/gradle.js';
import { ECOSYSTEMS } from '../src/ecosystems/index.js';
import { mavenSettings } from '../src/ecosystems/maven.js';
import { npmrc } from '../src/ecosystems/npm.js';
import { registriesJson } from '../src/ecosystems/spm.js';
import type { Ecosystem } from '../src/ecosystems/types.js';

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

describe('configuración', () => {
  it('genera settings.xml con mirror y escapa credenciales', () => {
    const xml = mavenSettings({ url: 'https://x/m/', username: 'ci', password: 'a<b&c' });
    expect(xml).toContain('<mirrorOf>*</mirrorOf>');
    expect(xml).not.toContain('github');
    expect(xml).toContain('a&lt;b&amp;c');
  });

  it('genera el init script de Gradle con y sin enforce', () => {
    expect(gradleInit('https://x/m/', true)).toContain("repo.name != 'githubPackages'");
    expect(gradleInit('https://x/m/', true)).toContain('platformArtifacts');
    expect(gradleInit('https://x/m/', true)).toContain('redirigido');
    expect(gradleInit('https://x/m/', false)).not.toContain('redirigido');
    expect(gradleInit('https://x/m/', true)).toContain('repo.allowInsecureProtocol = false');
    expect(gradleInit('http://nx:8081/repository/maven-public/', true)).toContain('repo.allowInsecureProtocol = true');
    expect(mergeProperties('org.gradle.jvmargs=-Xmx2g\na=1\n', { a: '2' })).toBe('org.gradle.jvmargs=-Xmx2g\na=2\n');
  });

  it('genera .npmrc según el proveedor', () => {
    expect(npmrc('jfrog', 'https://jf/api/npm/npm/', 'ci', 'p')).toContain('//jf/api/npm/npm/:_auth=');
    expect(npmrc('nexus', 'https://nx/repository/npm-group/', 'ci', 'p')).toContain(
      'registry=https://nx/repository/npm-group/',
    );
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
