export interface Property {
  property_name: string;
  value_type: string;
  description?: string;
  allowed_values?: string[] | null;
  required?: boolean;
  values_editable_by?: string | null;
}
export type Action = 'crear' | 'actualizar' | 'sin cambios' | 'conflicto';
export interface PlanItem {
  want: Property;
  action: Action;
  currentType?: string;
}

const editable = { required: false, values_editable_by: 'org_actors' };
export const DESIRED: Property[] = [
  {
    property_name: 'tribu',
    value_type: 'string',
    description: 'Tribu dueña (kebab-case). La fija platform-selfservice.',
  },
  {
    property_name: 'squad',
    value_type: 'string',
    description: 'Squad dueño (kebab-case). La fija platform-selfservice.',
  },
  {
    property_name: 'family',
    value_type: 'single_select',
    description: 'Familia del componente.',
    allowed_values: ['backend-ms', 'backend-fun', 'backend-api', 'mobile', 'library', 'infra'],
  },
  {
    property_name: 'stack',
    value_type: 'single_select',
    description: 'Stack del componente.',
    allowed_values: [
      'java',
      'nodejs',
      'golang',
      'python',
      'android',
      'ios',
      'react-native',
      'maven',
      'gradle',
      'npm',
      'openapi',
      'terraform',
      'none',
    ],
  },
  {
    property_name: 'branching',
    value_type: 'single_select',
    description: 'Estrategia de ramas.',
    allowed_values: ['tbd', 'gitflow'],
  },
  {
    property_name: 'dominio',
    value_type: 'single_select',
    description:
      'Dominio del componente: elige la identidad de Azure del pipeline junto con tribu y squad (platform-infrastructure/catalog/dominios.json).',
    allowed_values: ['mobile-android', 'mobile-ios', 'backend-ms', 'backend-api', 'backend-fun'],
  },
].map((p) => ({ ...p, ...editable }));

const same = (a?: string[] | null, b?: string[] | null) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function plan(current: Property[], desired: Property[] = DESIRED): PlanItem[] {
  return desired.map((p) => {
    const cur = current.find((c) => c.property_name === p.property_name);
    if (!cur) return { want: p, action: 'crear' };
    if (cur.value_type !== p.value_type) return { want: p, action: 'conflicto', currentType: cur.value_type };
    const curValues = cur.allowed_values ?? [];
    const want = p.allowed_values
      ? { ...p, allowed_values: [...curValues, ...p.allowed_values.filter((v) => !curValues.includes(v))] }
      : p;
    const unchanged =
      same(want.allowed_values, cur.allowed_values) &&
      (want.description ?? '') === (cur.description ?? '') &&
      want.values_editable_by === (cur.values_editable_by ?? 'org_actors') &&
      want.required === (cur.required ?? false);
    return { want, action: unchanged ? 'sin cambios' : 'actualizar' };
  });
}
