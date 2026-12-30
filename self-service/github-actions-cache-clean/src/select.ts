export interface Cache {
  id?: number;
  key?: string;
  ref?: string;
  size_in_bytes?: number;
  last_accessed_at?: string;
}

const REF = /^refs\/(heads|pull|tags)\/[A-Za-z0-9._/-]+$/;
const BRANCH = /^[A-Za-z0-9._/-]+$/;

export function normalizeRef(ref: string): string {
  if (!ref) return '';
  if (ref.startsWith('refs/')) {
    if (!REF.test(ref) || ref.includes('..')) throw new Error(`ref inválida: ${ref}`);
    return ref;
  }
  if (!BRANCH.test(ref) || ref.includes('..')) throw new Error(`ref inválida: ${ref}`);
  return `refs/heads/${ref}`;
}

export function select(caches: Cache[], unusedDays: number, now: Date): Cache[] {
  if (!unusedDays) return caches;
  const limit = now.getTime() - unusedDays * 86_400_000;
  return caches.filter((c) => !c.last_accessed_at || Date.parse(c.last_accessed_at) <= limit);
}

export const mb = (bytes: number): string => (bytes / 1_048_576).toFixed(1);
