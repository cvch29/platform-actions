export interface Published {
  client_id: string;
  key_vault: string;
}
export interface Found extends Published {
  unidad: string;
  equipo: string;
  dominio: string;
  stacks: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PART = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;
const KV = /^[a-zA-Z][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$/;

export function parseFound(text: string): Found[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('identities debe ser una lista');
  return data.map((x) => {
    const f = x as Partial<Found>;
    for (const k of ['unidad', 'equipo', 'dominio'] as const)
      if (typeof f[k] !== 'string' || !PART.test(f[k])) throw new Error(`identities: ${k} inválido (${String(f[k])})`);
    if (!Array.isArray(f.stacks) || !f.stacks.length || f.stacks.some((s) => typeof s !== 'string' || !PART.test(s)))
      throw new Error(`identities: stacks inválido en ${f.unidad}/${f.equipo}/${f.dominio}`);
    if (typeof f.client_id !== 'string' || !UUID.test(f.client_id))
      throw new Error('identities: client_id debe ser UUID');
    if (typeof f.key_vault !== 'string' || !KV.test(f.key_vault)) throw new Error('identities: key_vault inválido');
    return {
      unidad: f.unidad!,
      equipo: f.equipo!,
      dominio: f.dominio!,
      stacks: f.stacks,
      client_id: f.client_id,
      key_vault: f.key_vault,
    };
  });
}

export function parseCurrent(text: string | null): Record<string, Published> {
  if (!text) return {};
  const data: unknown = JSON.parse(text);
  if (typeof data !== 'object' || data === null || Array.isArray(data))
    throw new Error('La variable no es un objeto JSON');
  return data as Record<string, Published>;
}

export const keys = (f: Found, env: string): string[] =>
  f.stacks.map((s) => `${f.unidad}/${f.equipo}/${f.dominio}/${s}/${env}`);

export function merge(current: Record<string, Published>, env: string, found: Found[]): Record<string, Published> {
  const out: Record<string, Published> = {};
  for (const [k, v] of Object.entries(current)) if (!k.endsWith(`/${env}`)) out[k] = v;
  for (const f of found) for (const k of keys(f, env)) out[k] = { client_id: f.client_id, key_vault: f.key_vault };
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
