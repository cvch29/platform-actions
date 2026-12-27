import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ascJwt, compareBuild, maxBuild, nextPath } from '../src/asc.js';

describe('ascJwt', () => {
  it('firma ES256 en formato JOSE verificable con la llave pública', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const token = ascJwt('ABCDE12345', '00000000-0000-0000-0000-000000000000', pem, 1_000);
    const [h = '', p = '', s = ''] = token.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABCDE12345', typ: 'JWT' });
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(1200);
    expect(payload.aud).toBe('appstoreconnect-v1');
    const sig = Buffer.from(s, 'base64url');
    expect(sig.length).toBe(64);
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${p}`),
      { key: createPublicKey(pem), dsaEncoding: 'ieee-p1363' },
      sig,
    );
    expect(ok).toBe(true);
  });
});

describe('builds', () => {
  it('compara numéricamente, no como texto', () => {
    expect(compareBuild('10', '9')).toBeGreaterThan(0);
    expect(compareBuild('1.2', '1.10')).toBeLessThan(0);
    expect(compareBuild('3', '3.0')).toBe(0);
    expect(maxBuild(['9', '10', '2'])).toBe('10');
    expect(maxBuild([])).toBe('');
  });
});

describe('nextPath', () => {
  it('acepta solo el endpoint /builds de App Store Connect', () => {
    expect(nextPath('https://api.appstoreconnect.apple.com/v1/builds?cursor=AB&limit=200')).toBe(
      '/builds?cursor=AB&limit=200',
    );
    expect(nextPath(undefined)).toBeNull();
    expect(() => nextPath('https://evil.example/v1/builds?x=1')).toThrow();
    expect(() => nextPath('https://api.appstoreconnect.apple.com/v1/apps')).toThrow();
  });
});
