import { describe, expect, it } from 'vitest';

import { packageSwift, podspec, podspecPath, spmSupported, validate, type Binary } from '../src/distribution.js';

const bin: Binary = {
  name: 'PagosKit',
  version: '1.2.0-rc.1',
  url: 'https://nexus.corp/repository/ios-binaries/PagosKit/1.2.0-rc.1/PagosKit.xcframework.zip',
  checksum: 'a'.repeat(64),
  deploymentTarget: '15.0',
};

describe('library-distribute', () => {
  it('valida los datos del binario', () => {
    expect(validate(bin)).toBe(bin);
    expect(() => validate({ ...bin, name: 'pagos-kit' })).toThrow('name');
    expect(() => validate({ ...bin, version: 'v1.2.0' })).toThrow('version');
    expect(() => validate({ ...bin, url: 'https://u:p@nexus.corp/x.zip' })).toThrow('url');
    expect(() => validate({ ...bin, url: 'https://nexus.corp/x.zip?a=1' })).toThrow('url');
    expect(() => validate({ ...bin, checksum: 'abc' })).toThrow('checksum');
    expect(() => validate({ ...bin, deploymentTarget: '15' })).toThrow('deployment-target');
    expect(
      validate({ ...bin, url: 'http://192.168.1.199:8081/repository/ios/PagosKit.xcframework.zip' }).url,
    ).toContain('http://');
  });

  it('arma el podspec con fuente http, sha256 y el xcframework', () => {
    const spec = JSON.parse(podspec(bin, { summary: '', homepage: 'https://github.com/org/pagos-kit', owner: 'org' }));
    expect(podspecPath(bin)).toBe('Specs/PagosKit/1.2.0-rc.1/PagosKit.podspec.json');
    expect(spec).toMatchObject({
      name: 'PagosKit',
      version: '1.2.0-rc.1',
      platforms: { ios: '15.0' },
      source: { http: bin.url, sha256: bin.checksum },
      vendored_frameworks: 'PagosKit.xcframework',
      license: { type: 'Proprietary' },
    });
    expect(spec.summary).toContain('PagosKit');
  });

  it('arma el Package.swift con binaryTarget y solo con https', () => {
    const pkg = packageSwift(bin);
    expect(pkg.startsWith('// swift-tools-version:5.9\n')).toBe(true);
    expect(pkg).toContain(`.binaryTarget(name: "PagosKit", url: "${bin.url}", checksum: "${bin.checksum}")`);
    expect(pkg).toContain('.iOS("15.0")');
    expect(spmSupported(bin.url)).toBe(true);
    expect(spmSupported('http://192.168.1.199:8081/repository/ios/PagosKit.xcframework.zip')).toBe(false);
  });
});
