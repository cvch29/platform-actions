import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { resolveContract } from '../src/contracts.js';

const base = () => {
  const root = mkdtempSync(join(tmpdir(), 'e2e-'));
  const dir = join(root, 'svc');
  const work = join(dir, '.e2e');
  mkdirSync(join(work, 'contracts'), { recursive: true });
  return { root, dir, work };
};
const remote = {
  name: 'inv',
  env: 'INV_URL',
  contract: { repo: 'org/ms-inv', ref: 'v1.0.0', path: 'api/openapi.yaml' },
};

describe('resolveContract', () => {
  it('contrato local', async () => {
    const { dir, work } = base();
    writeFileSync(join(dir, 'c.yaml'), 'openapi: 3.0.3');
    const r = await resolveContract({ name: 'a', env: 'A', contract: { file: 'c.yaml' } }, { dir, work, ci: true });
    expect(r.path).toBe(join(dir, 'c.yaml'));
    await expect(
      resolveContract({ name: 'a', env: 'A', contract: { file: 'x.yaml' } }, { dir, work, ci: true }),
    ).rejects.toThrow(/no existe/);
  });

  it('contrato remoto con token: lee el archivo en el tag', async () => {
    const { dir, work } = base();
    const fetcher = vi.fn(async () => new Response('openapi: 3.0.3', { status: 200 }));
    const r = await resolveContract(remote, { dir, work, ci: true, token: 't', fetcher: fetcher as never });
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.github.com/repos/org/ms-inv/contents/api/openapi.yaml?ref=v1.0.0',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer t' }) }),
    );
    expect(readFileSync(r.path, 'utf8')).toBe('openapi: 3.0.3');
    expect(r.origin).toBe('org/ms-inv@v1.0.0:api/openapi.yaml');
  });

  it('error HTTP explícito', async () => {
    const { dir, work } = base();
    const fetcher = async () => new Response('', { status: 404 });
    await expect(
      resolveContract(remote, { dir, work, ci: true, token: 't', fetcher: fetcher as never }),
    ).rejects.toThrow(/HTTP 404/);
  });

  it('sin token: en local usa el repo clonado al lado, en CI falla', async () => {
    const { root, dir, work } = base();
    mkdirSync(join(root, 'ms-inv', 'api'), { recursive: true });
    writeFileSync(join(root, 'ms-inv', 'api', 'openapi.yaml'), 'x');
    const local = await resolveContract(remote, { dir, work, ci: false });
    expect(local.path).toBe(join(root, 'ms-inv', 'api', 'openapi.yaml'));
    expect(local.warning).toMatch(/copia local/);
    await expect(resolveContract(remote, { dir, work, ci: true })).rejects.toThrow(/token/);
  });
});
