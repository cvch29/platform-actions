import { describe, expect, it } from 'vitest';

import { login, loginWithRetry, missingCredentials } from '../src/login.js';

const reply = (status: number, body: unknown) =>
  (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;
const boom = (code: string) =>
  (async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code } });
  }) as typeof fetch;

describe('missingCredentials', () => {
  it('lista lo que falta', () => {
    expect(missingCredentials('', '')).toMatch(
      /^faltan VAULT_ROLE_ID y VAULT_SECRET_ID: .*<DEV\|QA\|PROD>_<clave>_VAULT_ROLE_ID/,
    );
    expect(missingCredentials('r', '')).toMatch(/^faltan VAULT_SECRET_ID: /);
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
      transient: false,
    });
  });
});

describe('loginWithRetry', () => {
  const seq = (...responses: (() => Promise<Response>)[]) => {
    let i = 0;
    return (async () => responses[Math.min(i++, responses.length - 1)]!()) as typeof fetch;
  };
  const ok = async () => new Response(JSON.stringify({ auth: { client_token: 'hvs.x' } }), { status: 200 });
  const sealed = async () => new Response(JSON.stringify({ errors: ['Vault is sealed'] }), { status: 503 });
  const refused = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  };
  const denied = async () => new Response(JSON.stringify({ errors: ['invalid role or secret ID'] }), { status: 400 });
  const noWait = async () => undefined;

  it('reintenta errores de red y 5xx hasta 2 veces', async () => {
    const logs: string[] = [];
    const r = await loginWithRetry('https://v', 'r', 's', (m) => logs.push(m), seq(refused, sealed, ok), noWait);
    expect(r).toEqual({ token: 'hvs.x' });
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatch(/^Intento 1 de 3 falló .*conexión rechazada.*reintento en 3 s$/);
  });

  it('se rinde después de 3 intentos', async () => {
    const logs: string[] = [];
    const r = await loginWithRetry('https://v', 'r', 's', (m) => logs.push(m), seq(sealed), noWait);
    expect(r).toMatchObject({ error: expect.stringMatching(/HTTP 503/) });
    expect(logs).toHaveLength(2);
  });

  it('no reintenta un AppRole rechazado (400)', async () => {
    const logs: string[] = [];
    const r = await loginWithRetry('https://v', 'r', 's', (m) => logs.push(m), seq(denied, ok), noWait);
    expect(r).toMatchObject({ error: expect.stringMatching(/HTTP 400/), transient: false });
    expect(logs).toHaveLength(0);
  });
});
