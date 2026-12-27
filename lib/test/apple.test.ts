import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { APPLE_RX, loadP8, normalizeFingerprint, validity } from '../src/apple.js';

const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

describe('normalizeFingerprint', () => {
  it('acepta la salida de openssl y la de node', () => {
    expect(normalizeFingerprint('SHA1 Fingerprint=AB:cd:01')).toBe('ABCD01');
    expect(normalizeFingerprint('ab:CD:01')).toBe('ABCD01');
    expect(normalizeFingerprint('abcd01')).toBe('ABCD01');
  });
});

describe('validity', () => {
  const now = new Date('2026-12-27T00:00:00Z');
  it('distingue vigente, por vencer, vencido y aún no válido', () => {
    expect(validity(new Date('2026-01-01'), new Date('2027-06-01'), 60, now).status).toBe('valid');
    expect(validity(new Date('2026-01-01'), new Date('2027-01-20'), 60, now).status).toBe('expiring');
    expect(validity(new Date('2025-01-01'), new Date('2026-12-01'), 60, now).status).toBe('expired');
    expect(validity(new Date('2027-01-01'), new Date('2028-01-01'), 60, now).status).toBe('not-yet-valid');
  });
});

describe('loadP8', () => {
  it('acepta PEM, PEM en base64 y ruta', () => {
    expect(loadP8(pem)).toBe(pem);
    expect(loadP8(Buffer.from(pem).toString('base64'))).toBe(pem);
    const dir = mkdtempSync(join(tmpdir(), 'p8-'));
    const file = join(dir, 'AuthKey_ABCDEFGHIJ.p8');
    writeFileSync(file, pem);
    expect(loadP8(file)).toBe(pem);
  });
  it('rechaza contenido que no es una llave', () => {
    expect(() => loadP8('')).toThrow();
    expect(() => loadP8(Buffer.from('hola').toString('base64'))).toThrow();
  });
});

describe('APPLE_RX', () => {
  it('valida build settings con condiciones', () => {
    expect(APPLE_RX.buildSetting.test('CODE_SIGN_IDENTITY[sdk=iphoneos*]')).toBe(true);
    expect(APPLE_RX.buildSetting.test('PROVISIONING_PROFILE_SPECIFIER')).toBe(true);
    expect(APPLE_RX.buildSetting.test('bad key')).toBe(false);
  });
});
