import { netReason, VAULT_TIMEOUT_MS, vaultErrors } from '@platform-actions/lib/vault';

export type Read = { data: Record<string, unknown> } | { error: 'not-found' | 'forbidden' | 'other'; detail: string };

export async function readPath(
  url: string,
  prefix: string,
  path: string,
  token: string,
  f: typeof fetch = fetch,
): Promise<Read> {
  let res: Response;
  try {
    res = await f(`${url}/v1/${prefix}/data/${path}`, {
      headers: { 'x-vault-token': token },
      signal: AbortSignal.timeout(VAULT_TIMEOUT_MS),
    });
  } catch (e) {
    return { error: 'other', detail: netReason(e) };
  }
  const body = await res.text();
  if (res.status === 404) return { error: 'not-found', detail: 'HTTP 404' };
  if (res.status === 403) return { error: 'forbidden', detail: 'HTTP 403' };
  if (res.status !== 200) {
    const why = vaultErrors(body);
    return { error: 'other', detail: `HTTP ${res.status}${why ? `: ${why}` : ''}` };
  }
  try {
    const data = (JSON.parse(body) as { data?: { data?: unknown } }).data?.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) return { data: data as Record<string, unknown> };
  } catch {
    return { error: 'other', detail: 'respuesta que no es JSON' };
  }
  return { error: 'other', detail: 'respuesta sin data.data (¿el mount es KV v2?)' };
}

export async function revoke(url: string, token: string, f: typeof fetch = fetch): Promise<string> {
  try {
    const res = await f(`${url}/v1/auth/token/revoke-self`, {
      method: 'POST',
      headers: { 'x-vault-token': token },
      signal: AbortSignal.timeout(VAULT_TIMEOUT_MS),
    });
    return res.status === 204 || res.status === 200 ? '' : `HTTP ${res.status}`;
  } catch (e) {
    return netReason(e);
  }
}
