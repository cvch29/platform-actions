import { sleep } from '@platform-actions/lib/action';
import { netReason, VAULT_TIMEOUT_MS, vaultErrors } from '@platform-actions/lib/vault';

export type Login = { token: string } | { error: string; transient: boolean };

export const RETRIES = 2;

export function missingCredentials(roleId: string, secretId: string): string {
  const missing = [roleId ? '' : 'VAULT_ROLE_ID', secretId ? '' : 'VAULT_SECRET_ID'].filter(Boolean);
  return missing.length
    ? `faltan ${missing.join(' y ')}: el orquestador los lee de los secretos de organización <DEV|QA|PROD>_<clave>_VAULT_ROLE_ID y _VAULT_SECRET_ID (clave del catálogo vault-approles.yml, ver el log de validation). Revisa que existan y que el repo esté en su visibilidad (github-org-vault-secrets)`
    : '';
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
    return { error: `Vault no responde en ${url} desde este runner (${netReason(e)})`, transient: true };
  }
  const body = await res.text();
  if (res.status !== 200) {
    const why = vaultErrors(body);
    let error = `AppRole rechazado en ${url} (HTTP ${res.status}${why ? `: ${why}` : ''})`;
    if (res.status === 400 || res.status === 403)
      error +=
        '. Revisa en Vault: secret_id vencido o sin usos (secret_id_ttl / secret_id_num_uses), IP del runner fuera de secret_id_bound_cidrs / token_bound_cidrs, VAULT_ROLE_ID y VAULT_SECRET_ID de roles distintos o AppRole no montado en approle/';
    return { error, transient: res.status === 429 || res.status >= 500 };
  }
  try {
    const token = (JSON.parse(body) as { auth?: { client_token?: unknown } }).auth?.client_token;
    if (typeof token === 'string' && token) return { token };
  } catch {
    return { error: 'Vault respondió al login con un cuerpo que no es JSON', transient: false };
  }
  return { error: 'Vault respondió sin client_token', transient: false };
}

export async function loginWithRetry(
  url: string,
  roleId: string,
  secretId: string,
  log: (msg: string) => void,
  f: typeof fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
): Promise<Login> {
  for (let attempt = 1; ; attempt++) {
    const r = await login(url, roleId, secretId, f);
    if ('token' in r || !r.transient || attempt > RETRIES) return r;
    const delay = 3000 * attempt;
    log(`Intento ${attempt} de ${RETRIES + 1} falló (${r.error}): reintento en ${delay / 1000} s`);
    await wait(delay);
  }
}
