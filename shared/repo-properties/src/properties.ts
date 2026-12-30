export { DOMAIN_PREFIXES, domainOf } from '@platform-actions/lib/ownership';

export const KNOWN = [
  'cp_vertical',
  'cp_squad',
  'cp_team',
  'cp_technology',
  'proyecto',
  'cp_sonar_quality_gate',
] as const;

const OPTIONAL = new Set(['proyecto', 'cp_squad', 'cp_team', 'cp_sonar_quality_gate']);

const GROUPS: [string, (name: string) => boolean][] = [
  ['Ownership', (n) => ['cp_vertical', 'cp_squad', 'cp_team', 'proyecto'].includes(n)],
  ['Componente', (n) => n === 'cp_technology' || n === 'dominio'],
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

export function ownerGroup(props: Properties): { kind: 'squad' | 'team' | ''; value: string; error: string } {
  const squad = props.cp_squad ?? '';
  const team = props.cp_team ?? '';
  if (squad && team) return { kind: '', value: '', error: 'el repo declara cp_squad y cp_team: deben ser excluyentes' };
  if (squad) return { kind: 'squad', value: squad, error: '' };
  if (team) return { kind: 'team', value: team, error: '' };
  return { kind: '', value: '', error: '' };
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
