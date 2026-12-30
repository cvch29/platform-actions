export interface Entry {
  vertical: string;
  squad?: string;
  team?: string;
  technology: string;
}
export interface Tecnologia {
  grants: string[];
  key_vault?: string;
}
export interface Catalog {
  verticales: Record<string, { squads?: string[]; teams?: string[] }>;
  tecnologias: Record<string, Tecnologia>;
}
export type Accion = 'alta' | 'baja';
export interface Result {
  next: Entry[];
  changed: boolean;
  error?: string;
}

export const NAME = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;

export const grupoOf = (e: Entry): { kind: 'squad' | 'team'; value: string } =>
  e.squad ? { kind: 'squad', value: e.squad } : { kind: 'team', value: e.team ?? '' };

export const key = (e: Entry): string => [e.vertical, grupoOf(e).value, e.technology].join('/');

export const query = (e: Entry): string => {
  const g = grupoOf(e);
  return `props.cp_vertical:${e.vertical} props.cp_${g.kind}:${g.value} props.cp_technology:${e.technology}`;
};

export const subject = (e: Entry): string => {
  const g = grupoOf(e);
  return `repository_owner_id:<org>:repo_property_cp_vertical:${e.vertical}:repo_property_cp_${g.kind}:${g.value}:repo_property_cp_technology:${e.technology}:environment:<ambiente>`;
};

export function validate(c: Catalog, e: Entry): string[] {
  const errors: string[] = [];
  if (!e.squad === !e.team) errors.push('Indica squad o team (uno de los dos: son excluyentes)');
  const v = c.verticales[e.vertical];
  if (!v) errors.push(`La vertical ${e.vertical} no está en catalog/verticales.json`);
  else if (e.squad && !(v.squads ?? []).includes(e.squad))
    errors.push(`El squad ${e.squad} no pertenece a la vertical ${e.vertical} en catalog/verticales.json`);
  else if (e.team && !(v.teams ?? []).includes(e.team))
    errors.push(`El team ${e.team} no pertenece a la vertical ${e.vertical} en catalog/verticales.json`);
  if (!c.tecnologias[e.technology])
    errors.push(
      `La tecnología ${e.technology} no está en catalog/tecnologias.json (${Object.keys(c.tecnologias).join(', ')})`,
    );
  return errors;
}

export const entry = (vertical: string, squad: string, team: string, technology: string): Entry =>
  squad ? { vertical, squad, technology } : { vertical, team, technology };

export function parse(text: string): Entry[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('registro.json debe ser una lista');
  return data.map((x) => {
    const e = x as Partial<Entry>;
    if (typeof e.vertical !== 'string' || typeof e.technology !== 'string')
      throw new Error('registro.json: cada entrada lleva vertical y technology');
    if ((typeof e.squad === 'string') === (typeof e.team === 'string'))
      throw new Error('registro.json: cada entrada lleva squad o team (uno de los dos)');
    return entry(e.vertical, e.squad ?? '', e.team ?? '', e.technology);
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
  if (!next.some((x) => x.vertical === e.vertical))
    return {
      next: current,
      changed: false,
      error: `Es la última identidad de la vertical ${e.vertical}: su Key Vault quedaría sin uso y el stack lo protege con prevent_destroy (quítalo a mano si de verdad hay que borrarlo)`,
    };
  return { next, changed: true };
}

export const serialize = (entries: Entry[]): string =>
  entries.length ? `[\n${entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n` : '[]\n';
