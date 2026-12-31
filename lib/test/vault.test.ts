import { describe, expect, it } from 'vitest';

import { netReason, skipTlsVerify, vaultErrors, vaultUrl } from '../src/vault.js';

describe('vaultUrl', () => {
  it('normaliza y valida', () => {
    expect(vaultUrl('https://vault:8200/')).toEqual({ url: 'https://vault:8200' });
    expect(vaultUrl('')).toEqual({ error: 'vault-url vacío (variable VAULT_URL)' });
    expect(vaultUrl('ftp://vault')).toMatchObject({ error: expect.stringMatching(/inválido/) });
  });
});

describe('netReason', () => {
  it('traduce códigos de red', () => {
    expect(netReason({ cause: { code: 'ECONNREFUSED' } })).toBe('conexión rechazada');
    expect(netReason({ name: 'TimeoutError' })).toBe('timeout');
    expect(netReason({ cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' } })).toMatch(/TLS/);
  });
});

describe('vaultErrors', () => {
  it('lee errors[] o el cuerpo crudo', () => {
    expect(vaultErrors('{"errors":["permission denied"]}')).toBe('permission denied');
    expect(vaultErrors('bad gateway')).toBe('bad gateway');
  });
});

describe('skipTlsVerify', () => {
  it('solo desactiva la verificación cuando se pide', () => {
    const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    const msgs: string[] = [];
    skipTlsVerify(false, (m) => msgs.push(m));
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
    skipTlsVerify(true, (m) => msgs.push(m));
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe('0');
    expect(msgs).toHaveLength(1);
    if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  });
});
