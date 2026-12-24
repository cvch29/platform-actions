export interface Entry {
  tribu: string;
  squad: string;
  dominio: string;
}
export interface Catalog {
  tribus: Record<string, { squads: string[] }>;
  dominios: Record<string, { grants: string[] }>;
}
export type Accion = 'alta' | 'baja';
export interface Result {
  next: Entry[];
  changed: boolean;
  error?: string;
}

export const TRIBU = /^[a-z][a-z0-9]{1,12}$/;
export const NAME = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;

export const key = (e: Entry): string => `${e.tribu}/${e.squad}/${e.dominio}`;

export const query = (e: Entry): string => `props.tribu:${e.tribu} props.squad:${e.squad} props.dominio:${e.dominio}`;

export function validate(c: Catalog, e: Entry): string[] {
  const errors: string[] = [];
  const tribu = c.tribus[e.tribu];
  if (!tribu) errors.push(`La tribu ${e.tribu} no está en catalog/tribus.json`);
  else if (!tribu.squads.includes(e.squad))
    errors.push(`El squad ${e.squad} no pertenece a la tribu ${e.tribu} en catalog/tribus.json`);
  if (!c.dominios[e.dominio]) errors.push(`El dominio ${e.dominio} no está en catalog/dominios.json`);
  return errors;
}

export function parse(text: string): Entry[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('registro.json debe ser una lista');
  return data.map((x) => {
    const e = x as Partial<Entry>;
    if (typeof e.tribu !== 'string' || typeof e.squad !== 'string' || typeof e.dominio !== 'string')
      throw new Error('registro.json: cada entrada lleva tribu, squad y dominio');
    return { tribu: e.tribu, squad: e.squad, dominio: e.dominio };
  });
}

export function apply(current: Entry[], e: Entry, accion: Accion): Result {
  const k = key(e);
  const present = current.some((x) => key(x) === k);
  if (accion === 'alta') {
    if (present) return { next: current, changed: false };
    return { next: [...current, e].sort((a, b) => key(a).localeCompare(key(b))), changed: true };
  }
  if (!present) return { next: current, changed: false };
  const next = current.filter((x) => key(x) !== k);
  if (!next.some((x) => x.tribu === e.tribu))
    return {
      next: current,
      changed: false,
      error: `Es la última identidad de la tribu ${e.tribu}: su Key Vault quedaría sin uso y el stack lo protege con prevent_destroy (quítalo a mano si de verdad hay que borrarlo)`,
    };
  return { next, changed: true };
}

export const serialize = (entries: Entry[]): string =>
  entries.length ? `[\n${entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n` : '[]\n';
