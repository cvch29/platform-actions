export const KNOWN = ['unidad', 'equipo', 'proyecto', 'dominio', 'stack', 'branching'] as const;

const OPTIONAL = new Set(['proyecto']);

const GROUPS: [string, (name: string) => boolean][] = [
  ['Ownership', (n) => n === 'unidad' || n === 'equipo' || n === 'proyecto'],
  ['Componente', (n) => n === 'dominio' || n === 'stack'],
  ['Flujo', (n) => n === 'branching'],
  ['Calidad', (n) => n.includes('quality')],
];

export type Properties = Record<string, string>;

export function normalize(values: { property_name: string; value: unknown }[]): Properties {
  const out: Properties = {};
  for (const { property_name, value } of values) {
    if (typeof value === 'string' && value) out[property_name] = value;
    else if (Array.isArray(value) && value.length) out[property_name] = value.join(',');
  }
  return out;
}

export const label = (name: string): string => name.replace(/^property_/, '');

export function rows(props: Properties): string[][] {
  const names = [...new Set([...KNOWN.filter((n) => !OPTIONAL.has(n) || props[n]), ...Object.keys(props).sort()])];
  const group = (n: string) => GROUPS.find(([, match]) => match(n))?.[0] ?? 'Otras';
  const order = [...GROUPS.map(([g]) => g), 'Otras'];
  const sorted = names
    .map((n, i) => ({ n, g: group(n), i }))
    .sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g) || a.i - b.i);
  return sorted.map(({ n, g }, k) => [k > 0 && sorted[k - 1]!.g === g ? '' : g, label(n), props[n] ?? '—']);
}
