import { describe, expect, it } from 'vitest';

import {
  checkRepo,
  checkUrl,
  isHttp,
  mergeNetrc,
  repoFor,
  repoUrl,
  secretsToMask,
  supports,
} from '../src/providers.js';

describe('providers', () => {
  it('arma las URLs por proveedor y ecosistema', () => {
    expect(repoUrl('nexus', 'https://nx.corp', 'maven', 'maven-group')).toBe('https://nx.corp/repository/maven-group/');
    expect(repoUrl('nexus', 'https://nx.corp', 'pip', 'pypi')).toBe('https://nx.corp/repository/pypi/simple/');
    expect(repoUrl('jfrog', 'https://jf.corp/artifactory', 'npm', 'npm')).toBe(
      'https://jf.corp/artifactory/api/npm/npm/',
    );
    expect(repoUrl('jfrog', 'https://jf.corp/artifactory', 'spm', 'swift')).toBe(
      'https://jf.corp/artifactory/api/swift/swift',
    );
    expect(repoUrl('azure-artifacts', 'https://pkgs.dev.azure.com/org', 'maven', 'feed')).toBe(
      'https://pkgs.dev.azure.com/org/_packaging/feed/maven/v1',
    );
  });

  it('rechaza ecosistemas que el proveedor no soporta', () => {
    expect(() => repoUrl('nexus', 'https://nx.corp', 'spm', 'swift')).toThrow('nexus no soporta spm');
    expect(() => repoUrl('azure-artifacts', 'https://pkgs.dev.azure.com/org', 'go', 'feed')).toThrow(
      'azure-artifacts no soporta go',
    );
  });

  it('indica qué ecosistemas soporta cada proveedor', () => {
    expect(supports('nexus', 'gradle')).toBe(true);
    expect(supports('nexus', 'spm')).toBe(false);
    expect(supports('jfrog', 'spm')).toBe(true);
    expect(supports('azure-artifacts', 'go')).toBe(false);
    expect(supports('nexus', 'cargo')).toBe(false);
  });

  it('valida url y repositorio', () => {
    expect(checkUrl('jfrog', 'https://jf.corp/artifactory/')).toBe('https://jf.corp/artifactory');
    expect(() => checkUrl('jfrog', 'http://jf.corp')).toThrow();
    expect(() => checkUrl('jfrog', 'https://user:pass@jf.corp')).toThrow();
    expect(() => checkUrl('azure-artifacts', 'https://jf.corp')).toThrow('azure-artifacts');
    expect(() => checkRepo('repository', '../x')).toThrow('repository inválido');
  });

  it('acepta http solo con allow-http y nunca en azure-artifacts', () => {
    expect(() => checkUrl('nexus', 'http://192.168.1.199:8081/')).toThrow('ARTIFACT_ALLOW_HTTP');
    expect(checkUrl('nexus', 'http://192.168.1.199:8081/', true)).toBe('http://192.168.1.199:8081');
    expect(checkUrl('nexus', 'https://nx.corp', true)).toBe('https://nx.corp');
    expect(() => checkUrl('nexus', 'http://u:p@192.168.1.199:8081', true)).toThrow();
    expect(() => checkUrl('azure-artifacts', 'http://pkgs.dev.azure.com/org', true)).toThrow();
    expect(isHttp('http://nx:8081/repository/maven-public/')).toBe(true);
    expect(isHttp('https://nx/repository/maven-public/')).toBe(false);
  });

  it('reemplaza la entrada del host en .netrc y conserva las demás', () => {
    const cur = 'machine github.com\n  login a\n  password b\nmachine jf.corp\n  login old\n  password old\n';
    const out = mergeNetrc(cur, 'jf.corp', 'ci', 's3cret');
    expect(out).toContain('machine github.com');
    expect(out).not.toContain('old');
    expect(out).toContain('machine jf.corp\n  login ci\n  password s3cret');
  });

  it('enmascara la contraseña y sus codificaciones', () => {
    const m = secretsToMask('ci', 's3cret');
    expect(m).toContain('s3cret');
    expect(m).toContain(Buffer.from('ci:s3cret').toString('base64'));
  });

  it('repository con {type} se resuelve por tecnología', () => {
    expect(checkRepo('repository', '{type}-group')).toBe('{type}-group');
    expect(repoFor('{type}-group', 'maven')).toBe('maven-group');
    expect(repoFor('{type}-group', 'pip')).toBe('pypi-group');
    expect(repoFor('{type}-group', 'spm')).toBe('swift-group');
    expect(repoFor('libs', 'npm')).toBe('libs');
    expect(() => checkRepo('repository', '{tipo}-group')).toThrow('repository inválido');
  });
});
