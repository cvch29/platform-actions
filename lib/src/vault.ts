export const VAULT_TIMEOUT_MS = 15_000;
const URL_RX = /^https?:\/\/[A-Za-z0-9.-]+(:\d{2,5})?(\/[A-Za-z0-9._~%-]+)*\/?$/;

export function vaultUrl(raw: string): { url: string } | { error: string } {
  const url = raw.trim().replace(/\/+$/, '');
  if (!url) return { error: 'vault-url vacío (variable VAULT_URL)' };
  if (!URL_RX.test(url)) return { error: `vault-url inválido: ${url} (debe ser http(s)://host[:puerto])` };
  return { url };
}

export function skipTlsVerify(on: boolean, warn: (msg: string) => void): void {
  if (!on) return;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  warn(
    'tls-skip-verify=true: no se verifica el certificado TLS de Vault. Úsalo solo en sandbox; en otros ambientes confía en la CA (NODE_EXTRA_CA_CERTS).',
  );
}

export function netReason(e: unknown): string {
  const err = e as { name?: string; code?: string; cause?: { code?: string; name?: string } };
  const code = err?.cause?.code ?? err?.code ?? '';
  if (err?.name === 'TimeoutError' || err?.cause?.name === 'TimeoutError' || /TIMEDOUT|TIMEOUT/.test(code))
    return 'timeout';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'no resuelve el host';
  if (code === 'ECONNREFUSED') return 'conexión rechazada';
  if (code === 'ECONNRESET') return 'conexión cortada';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code))
    return `error TLS / certificado (${code}); confía en la CA o usa tls-skip-verify en sandbox`;
  return code ? `error de red (${code})` : 'error de red';
}

export function vaultErrors(body: string): string {
  try {
    const errors = (JSON.parse(body) as { errors?: unknown }).errors;
    if (Array.isArray(errors) && errors.length) return errors.map(String).join('; ').slice(0, 200);
  } catch {
    return body.trim().slice(0, 200);
  }
  return '';
}
