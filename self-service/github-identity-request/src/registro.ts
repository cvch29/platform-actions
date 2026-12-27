export interface Entry {
  unidad: string;
  equipo: string;
  dominio: string;
  stack?: string;
}
export interface Dominio {
  grants: string[];
  stacks: string[];
  key_vault?: string;
  key_vault_por_stack?: Record<string, string>;
}
export interface Catalog {
  unidades: Record<string, { equipos: string[] }>;
  dominios: Record<string, Dominio>;
}
export type Accion = 'alta' | 'baja';
export interface Result {
  next: Entry[];
  changed: boolean;
  error?: string;
}

export const NAME = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;

export const key = (e: Entry): string => [e.unidad, e.equipo, e.dominio, e.stack].filter(Boolean).join('/');

export const query = (e: Entry): string =>
  [
    `props.unidad:${e.unidad}`,
    `props.equipo:${e.equipo}`,
    `props.dominio:${e.dominio}`,
    e.stack && `props.stack:${e.stack}`,
  ]
    .filter(Boolean)
    .join(' ');

export const porStack = (d?: Dominio): boolean => !!d && Object.keys(d.key_vault_por_stack ?? {}).length > 0;

export const stacksOf = (d: Dominio, e: Entry): string[] => (e.stack ? [e.stack] : d.stacks);

export function validate(c: Catalog, e: Entry): string[] {
  const errors: string[] = [];
  const unidad = c.unidades[e.unidad];
  if (!unidad) errors.push(`La unidad ${e.unidad} no está en catalog/unidades.json`);
  else if (!unidad.equipos.includes(e.equipo))
    errors.push(`El equipo ${e.equipo} no pertenece a la unidad ${e.unidad} en catalog/unidades.json`);
  const d = c.dominios[e.dominio];
  if (!d) errors.push(`El dominio ${e.dominio} no está en catalog/dominios.json`);
  else if (porStack(d)) {
    if (!e.stack)
      errors.push(`El dominio ${e.dominio} tiene una identidad por stack: indica stack (${d.stacks.join(', ')})`);
    else if (!d.stacks.includes(e.stack))
      errors.push(`El stack ${e.stack} no pertenece al dominio ${e.dominio} (${d.stacks.join(', ')})`);
  } else if (e.stack)
    errors.push(
      `El dominio ${e.dominio} tiene una identidad para todos sus stacks (${d.stacks.join(', ')}): deja stack vacío`,
    );
  return errors;
}

export function parse(text: string): Entry[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('registro.json debe ser una lista');
  return data.map((x) => {
    const e = x as Partial<Entry>;
    if (typeof e.unidad !== 'string' || typeof e.equipo !== 'string' || typeof e.dominio !== 'string')
      throw new Error('registro.json: cada entrada lleva unidad, equipo y dominio');
    if (e.stack !== undefined && typeof e.stack !== 'string') throw new Error('registro.json: stack debe ser texto');
    return entry(e.unidad, e.equipo, e.dominio, e.stack);
  });
}

export const entry = (unidad: string, equipo: string, dominio: string, stack?: string): Entry =>
  stack ? { unidad, equipo, dominio, stack } : { unidad, equipo, dominio };

export function apply(current: Entry[], e: Entry, accion: Accion): Result {
  const k = key(e);
  const present = current.some((x) => key(x) === k);
  if (accion === 'alta') {
    if (present) return { next: current, changed: false };
    return { next: [...current, e].sort((a, b) => key(a).localeCompare(key(b))), changed: true };
  }
  if (!present) return { next: current, changed: false };
  const next = current.filter((x) => key(x) !== k);
  if (!next.some((x) => x.unidad === e.unidad))
    return {
      next: current,
      changed: false,
      error: `Es la última identidad de la unidad ${e.unidad}: su Key Vault quedaría sin uso y el stack lo protege con prevent_destroy (quítalo a mano si de verdad hay que borrarlo)`,
    };
  return { next, changed: true };
}

export const serialize = (entries: Entry[]): string =>
  entries.length ? `[\n${entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n` : '[]\n';
