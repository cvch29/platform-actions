import { existsSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

import type { Dependency } from './config.js';

export interface ContractSource {
  path: string;
  origin: string;
  warning?: string;
}

export interface ResolveOpts {
  dir: string;
  work: string;
  token?: string;
  apiUrl?: string;
  ci: boolean;
  fetcher?: typeof fetch;
}

export async function resolveContract(dep: Dependency, opts: ResolveOpts): Promise<ContractSource> {
  const c = dep.contract;
  if (c.file) {
    const p = resolve(opts.dir, c.file);
    if (!existsSync(p)) throw new Error(`${dep.name}: no existe el contrato ${c.file}`);
    return { path: p, origin: c.file };
  }
  const { repo, ref, path } = c as Required<Pick<typeof c, 'repo' | 'ref' | 'path'>>;
  const origin = `${repo}@${ref}:${path}`;
  const out = join(opts.work, 'contracts', `${dep.name}${extname(path) || '.yaml'}`);
  if (opts.token) {
    const api = (opts.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '');
    const url = `${api}/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`;
    const res = await (opts.fetcher ?? fetch)(url, {
      headers: {
        accept: 'application/vnd.github.raw+json',
        authorization: `Bearer ${opts.token}`,
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status !== 200) throw new Error(`${dep.name}: no se pudo leer ${origin} (HTTP ${res.status})`);
    writeFileSync(out, await res.text());
    return { path: out, origin };
  }
  const sibling = resolve(opts.dir, '..', basename(repo), path);
  if (!opts.ci && existsSync(sibling)) {
    return {
      path: sibling,
      origin: `${sibling} (copia local)`,
      warning: `${dep.name}: sin token se usa la copia local ${sibling}, no ${origin}`,
    };
  }
  throw new Error(
    `${dep.name}: ${origin} necesita un token con contents:read (input repo-token o GITHUB_TOKEN)` +
      (opts.ci ? '' : ` o el repositorio clonado junto a este (${sibling})`),
  );
}
