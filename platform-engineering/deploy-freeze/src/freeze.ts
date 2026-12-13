export interface Freeze {
  id: string;
  from: string;
  to: string;
  reason: string;
  by: string;
  exceptions: string[];
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function instant(value: string, name: string): Date {
  const d = new Date(value);
  if (!ISO.test(value) || Number.isNaN(d.getTime()))
    throw new Error(`${name} debe ser ISO 8601 con zona horaria (ej. 2026-12-24T18:00:00-05:00)`);
  return d;
}

export function parseFreezes(text: string): Freeze[] {
  if (!text.trim()) return [];
  const raw: unknown = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error('DEPLOY_FREEZE debe ser una lista JSON');
  return raw.map((x) => {
    const f = x as Partial<Freeze>;
    if (!f.id || !f.from || !f.to) throw new Error('DEPLOY_FREEZE: cada ventana lleva id, from y to');
    instant(f.from, 'from');
    instant(f.to, 'to');
    return { id: f.id, from: f.from, to: f.to, reason: f.reason ?? '', by: f.by ?? '', exceptions: f.exceptions ?? [] };
  });
}

export function blocking(list: Freeze[], now: Date, repository: string): Freeze[] {
  return list.filter((f) => new Date(f.from) <= now && now < new Date(f.to) && !f.exceptions.includes(repository));
}

export const prune = (list: Freeze[], now: Date): Freeze[] => list.filter((f) => new Date(f.to) > now);

export const upsert = (list: Freeze[], f: Freeze): Freeze[] => [...list.filter((x) => x.id !== f.id), f];

export function addException(list: Freeze[], id: string, repository: string): Freeze[] {
  if (!list.some((f) => f.id === id)) throw new Error(`No existe la ventana ${id}`);
  return list.map((f) => (f.id === id ? { ...f, exceptions: [...new Set([...f.exceptions, repository])] } : f));
}
