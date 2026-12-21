import { fail } from '@platform-actions/lib/action';

import { normalize } from './allowlist.js';

export function certifiedTask(text: string | null, file: string): string | null {
  if (text === null) return null;
  let info: unknown;
  try {
    info = JSON.parse(text);
  } catch {
    fail(`${file} del rc no es un JSON válido`);
  }
  const task = (info as { buildTask?: unknown } | null)?.buildTask;
  if (task === undefined) return null;
  if (typeof task !== 'string' || !task.trim()) fail(`${file} del rc tiene un buildTask no válido`);
  return normalize(task);
}
