export const KNOWN = ['tribu', 'squad', 'dominio', 'family', 'stack', 'branching'] as const;

export type Properties = Record<string, string>;

export function normalize(values: { property_name: string; value: unknown }[]): Properties {
  const out: Properties = {};
  for (const { property_name, value } of values) {
    if (typeof value === 'string' && value) out[property_name] = value;
    else if (Array.isArray(value) && value.length) out[property_name] = value.join(',');
  }
  return out;
}

export function rows(props: Properties): string[][] {
  const names = [...new Set([...KNOWN, ...Object.keys(props).sort()])];
  return names.map((n) => [n, props[n] ?? '—']);
}
