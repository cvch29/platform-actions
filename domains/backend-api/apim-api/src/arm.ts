import { sleep } from '@platform-actions/lib/action';
import { HttpError } from '@platform-actions/lib/http';

export const API_VERSION = '2022-08-01';
const ARM = 'https://management.azure.com';

export class Arm {
  constructor(
    private readonly token: string,
    readonly base: string,
  ) {}

  static service(token: string, subscription: string, resourceGroup: string, name: string): Arm {
    return new Arm(
      token,
      `/subscriptions/${subscription}/resourceGroups/${resourceGroup}/providers/Microsoft.ApiManagement/service/${name}`,
    );
  }

  url(path: string): string {
    const full = path.startsWith('https://') ? path : `${ARM}${this.base}${path}`;
    return full.includes('api-version=') ? full : `${full}${full.includes('?') ? '&' : '?'}api-version=${API_VERSION}`;
  }

  async call<T = unknown>(method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown, ifMatch = false): Promise<T> {
    const url = this.url(path);
    const headers: Record<string, string> = { authorization: `Bearer ${this.token}`, accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (ifMatch) headers['if-match'] = '*';
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(120_000),
        });
      } catch (e) {
        if (attempt >= 4) throw new Error(`${method} ${url}: ${e instanceof Error ? e.message : String(e)}`);
        await sleep(3000 * attempt);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await sleep(Number(res.headers.get('retry-after') ?? 0) * 1000 || 3000 * attempt);
        continue;
      }
      if (res.status === 202) return (await this.poll(res)) as T;
      const text = await res.text();
      if (!res.ok) throw new HttpError(res.status, method, url, text);
      return (text ? JSON.parse(text) : null) as T;
    }
  }

  async get<T = unknown>(path: string): Promise<T | null> {
    try {
      return await this.call<T>('GET', path);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }

  async list<T = Record<string, unknown>>(path: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | undefined = path;
    while (next) {
      const page: { value?: T[]; nextLink?: string } | null = await this.call('GET', next);
      items.push(...(page?.value ?? []));
      next = page?.nextLink;
    }
    return items;
  }

  private async poll(first: Response): Promise<unknown> {
    const async = first.headers.get('azure-asyncoperation');
    const location = first.headers.get('location');
    await first.text();
    if (!async && !location) return null;
    const headers = { authorization: `Bearer ${this.token}`, accept: 'application/json' };
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const res = await fetch((async ?? location) as string, { headers, signal: AbortSignal.timeout(60_000) });
      const text = await res.text();
      if (res.status === 202 || res.status === 429 || res.status >= 500) continue;
      if (!res.ok) throw new HttpError(res.status, 'GET', (async ?? location) as string, text);
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      if (!async) return body;
      const status = String(body?.status ?? '');
      if (status === 'Succeeded') return body;
      if (status === 'Failed' || status === 'Canceled')
        throw new Error(`Operación de APIM ${status}: ${JSON.stringify(body?.error ?? body).slice(0, 500)}`);
    }
    throw new Error('La operación de APIM no terminó en 10 minutos');
  }
}

export function armError(e: unknown): string {
  if (!(e instanceof HttpError)) return e instanceof Error ? e.message : String(e);
  try {
    const err = (
      JSON.parse(e.body) as { error?: { code?: string; message?: string; details?: { message?: string }[] } }
    ).error;
    const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
    return `HTTP ${e.status} ${err?.code ?? ''}: ${err?.message ?? e.body.slice(0, 300)}${details.length ? ` (${details.join('; ')})` : ''}`;
  } catch {
    return e.message;
  }
}
