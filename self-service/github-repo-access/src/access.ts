export type Permission = 'pull' | 'triage' | 'push' | 'maintain' | 'admin';

export function accessResult(current: string | null, op: 'grant' | 'revoke', permission: string): string | null {
  if (op === 'revoke') return current ? 'revocado' : null;
  if (current === permission) return null;
  return current ? `${current} → ${permission}` : `otorgado (${permission})`;
}
