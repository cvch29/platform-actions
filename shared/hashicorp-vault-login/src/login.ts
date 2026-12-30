import { netReason, VAULT_TIMEOUT_MS, vaultErrors } from '@platform-actions/lib/vault';

export type Login = { token: string } | { error: string };

export function missingCredentials(roleId: string, secretId: string): string {
  const missing = [roleId ? '' : 'VAULT_ROLE_ID', secretId ? '' : 'VAULT_SECRET_ID'].filter(Boolean);
  return missing.length ? `faltan ${missing.join(' y ')} (secrets del repo u organización)` : '';
}

export async function login(url: string, roleId: string, secretId: string, f: typeof fetch = fetch): Promise<Login> {
  let res: Response;
  try {
    res = await f(`${url}/v1/auth/approle/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role_id: roleId, secret_id: secretId }),
      signal: AbortSignal.timeout(VAULT_TIMEOUT_MS),
    });
  } catch (e) {
    return { error: `Vault no responde en ${url} desde este runner (${netReason(e)})` };
  }
  const body = await res.text();
  if (res.status !== 200) {
    const why = vaultErrors(body);
    let error = `AppRole rechazado en ${url} (HTTP ${res.status}${why ? `: ${why}` : ''})`;
    if (res.status === 400 || res.status === 403)
      error +=
        '. Revisa en Vault: secret_id vencido o sin usos (secret_id_ttl / secret_id_num_uses), IP del runner fuera de secret_id_bound_cidrs / token_bound_cidrs, VAULT_ROLE_ID y VAULT_SECRET_ID de roles distintos o AppRole no montado en approle/';
    return { error };
  }
  try {
    const token = (JSON.parse(body) as { auth?: { client_token?: unknown } }).auth?.client_token;
    if (typeof token === 'string' && token) return { token };
  } catch {
    return { error: 'Vault respondió al login con un cuerpo que no es JSON' };
  }
  return { error: 'Vault respondió sin client_token' };
}
