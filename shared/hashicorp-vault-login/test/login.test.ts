import { describe, expect, it } from 'vitest';

import { login, missingCredentials } from '../src/login.js';

const reply = (status: number, body: unknown) =>
  (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;
const boom = (code: string) =>
  (async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code } });
  }) as typeof fetch;

describe('missingCredentials', () => {
  it('lista lo que falta', () => {
    expect(missingCredentials('', '')).toBe('faltan VAULT_ROLE_ID y VAULT_SECRET_ID (secrets del repo u organización)');
    expect(missingCredentials('r', 's')).toBe('');
  });
});

describe('login', () => {
  it('devuelve el token', async () => {
    expect(await login('https://v', 'r', 's', reply(200, { auth: { client_token: 'hvs.x' } }))).toEqual({
      token: 'hvs.x',
    });
  });

  it('explica 400 con los errores de Vault y la pista de AppRole', async () => {
    const r = await login('https://v', 'r', 's', reply(400, { errors: ['invalid role or secret ID'] }));
    expect('error' in r && r.error).toMatch(
      /HTTP 400: invalid role or secret ID\)\. Revisa en Vault: secret_id vencido/,
    );
  });

  it('explica errores de red', async () => {
    const r = await login('https://v', 'r', 's', boom('ENOTFOUND'));
    expect('error' in r && r.error).toBe('Vault no responde en https://v desde este runner (no resuelve el host)');
  });

  it('respuesta sin token', async () => {
    expect(await login('https://v', 'r', 's', reply(200, { auth: {} }))).toEqual({
      error: 'Vault respondió sin client_token',
    });
  });
});
