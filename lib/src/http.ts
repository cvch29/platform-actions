import { fail, sleep } from './action.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly url: string,
    readonly body: string,
  ) {
    super(`HTTP ${status} ${method} ${url}: ${body.slice(0, 300)}`);
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  retry?: boolean;
  timeoutMs?: number;
}

export async function request<T = unknown>(url: string, o: RequestOptions = {}): Promise<T> {
  const method = o.method ?? 'GET';
  const retry = o.retry ?? method === 'GET';
  const headers: Record<string, string> = { accept: 'application/json', ...o.headers };
  let body: string | undefined;
  if (o.body !== undefined) {
    body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    headers['content-type'] ??= 'application/json';
  }
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
    } catch (e) {
      if (!retry || attempt >= 4) throw new Error(`${method} ${url}: ${e instanceof Error ? e.message : String(e)}`);
      await sleep(2000 * attempt);
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      if (!text) return null as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as T;
      }
    }
    if (retry && (res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(2000 * attempt);
      continue;
    }
    throw new HttpError(res.status, method, url, text);
  }
}

export function baseUrl(value: string, name: string): string {
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{2,5})?(\/[A-Za-z0-9._~%-]+)*\/?$/.test(value))
    fail(`${name} debe ser una URL https`);
  return value.replace(/\/+$/, '');
}
