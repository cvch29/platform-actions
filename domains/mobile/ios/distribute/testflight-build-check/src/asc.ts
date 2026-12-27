import { createPrivateKey, sign } from 'node:crypto';

export const ASC_URL = 'https://api.appstoreconnect.apple.com/v1';

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export function ascJwt(keyId: string, issuerId: string, pem: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' }));
  const unsigned = `${header}.${payload}`;
  const sig = sign('sha256', Buffer.from(unsigned), { key: createPrivateKey(pem), dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${b64url(sig)}`;
}

export function compareBuild(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function maxBuild(versions: string[]): string {
  return versions.reduce((m, v) => (!m || compareBuild(v, m) > 0 ? v : m), '');
}

export function nextPath(link: string | null | undefined): string | null {
  if (!link) return null;
  const next = new URL(link, ASC_URL);
  const base = new URL(ASC_URL);
  if (next.origin !== base.origin || next.pathname !== `${base.pathname}/builds`) {
    throw new Error(`Enlace de paginación inesperado de App Store Connect: ${next.origin}${next.pathname}`);
  }
  return `${next.pathname.slice(base.pathname.length)}${next.search}`;
}
