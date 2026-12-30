import { describe, expect, it } from 'vitest';

import { readPath, revoke } from '../src/vault.js';

const reply = (status: number, body: unknown) =>
  (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;
const boom = (code: string) =>
  (async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code } });
  }) as typeof fetch;

describe('readPath', () => {
  it('devuelve data.data', async () => {
    expect(
      await readPath('https://v', 'desarrollo', 'apps/a', 't', reply(200, { data: { data: { k: 'v' } } })),
    ).toEqual({
      data: { k: 'v' },
    });
  });

  it('clasifica 404, 403, otros y errores de red', async () => {
    expect(await readPath('https://v', 'p', 'a', 't', reply(404, { errors: [] }))).toMatchObject({
      error: 'not-found',
    });
    expect(await readPath('https://v', 'p', 'a', 't', reply(403, { errors: ['permission denied'] }))).toMatchObject({
      error: 'forbidden',
    });
    expect(await readPath('https://v', 'p', 'a', 't', reply(503, { errors: ['Vault is sealed'] }))).toEqual({
      error: 'other',
      detail: 'HTTP 503: Vault is sealed',
    });
    expect(await readPath('https://v', 'p', 'a', 't', reply(200, { data: { k: 'v' } }))).toMatchObject({
      error: 'other',
    });
    expect(await readPath('https://v', 'p', 'a', 't', boom('ECONNREFUSED'))).toEqual({
      error: 'other',
      detail: 'conexión rechazada',
    });
  });
});

describe('revoke', () => {
  it('204 es OK y otros códigos se informan', async () => {
    expect(await revoke('https://v', 't', (async () => new Response(null, { status: 204 })) as typeof fetch)).toBe('');
    expect(await revoke('https://v', 't', reply(403, ''))).toBe('HTTP 403');
  });
});
