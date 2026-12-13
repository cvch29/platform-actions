import { getOctokit } from '@actions/github';

import { sleep } from './action.js';

export type GitHub = ReturnType<typeof getOctokit>;

export function client(token: string): GitHub {
  const gh = getOctokit(token, { userAgent: 'platform-actions' });
  gh.hook.wrap('request', async (request, options) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await request(options);
      } catch (e) {
        const s = status(e);
        const retriable = s === undefined || s === 429 || s >= 500;
        if (options.method !== 'GET' || !retriable || attempt >= 4) throw e;
        await sleep(2000 * attempt);
      }
    }
  });
  return gh;
}

export function status(e: unknown): number | undefined {
  return typeof e === 'object' && e !== null && 'status' in e ? Number((e as { status: unknown }).status) : undefined;
}

export function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function orNull<T>(p: Promise<{ data: T }>): Promise<T | null> {
  try {
    return (await p).data;
  } catch (e) {
    if (status(e) === 404) return null;
    throw e;
  }
}

export async function exists(p: Promise<unknown>): Promise<boolean> {
  try {
    await p;
    return true;
  } catch (e) {
    if (status(e) === 404) return false;
    throw e;
  }
}

export async function tolerant<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

export function splitRepo(full: string): { owner: string; repo: string } {
  const [owner = '', repo = ''] = full.split('/');
  return { owner, repo };
}

export async function fileAt(
  gh: GitHub,
  owner: string,
  repo: string,
  path: string,
  ref: string,
): Promise<string | null> {
  const data = await orNull(gh.rest.repos.getContent({ owner, repo, path, ref }));
  if (!data || Array.isArray(data) || !('content' in data)) return null;
  return Buffer.from(data.content, 'base64').toString('utf8');
}
