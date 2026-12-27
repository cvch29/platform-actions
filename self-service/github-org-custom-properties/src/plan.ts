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
    property_name: 'unidad',
    value_type: 'single_select',
    description:
      'Unidad dueña: tribu de negocio o CoE (platform-infrastructure/catalog/unidades.json). La fija platform-selfservice.',
    allowed_values: ['canales-digitales', 'canales-tradicionales', 'coe-ingenieria'],
  },
  {
    property_name: 'equipo',
    value_type: 'string',
    description: 'Equipo dueño dentro de la unidad: squad o equipo del CoE (kebab-case). La fija platform-selfservice.',
  },
  {
    property_name: 'proyecto',
    value_type: 'string',
    description: 'Proyecto (opcional, informativo): no interviene en identidades ni permisos.',
  },
  {
    property_name: 'dominio',
    value_type: 'single_select',
    description:
      'Dominio del componente (= carpetas domains/ de platform-actions): orquestador, validaciones e identidad de Azure junto con unidad, equipo y stack (platform-infrastructure/catalog/dominios.json).',
    allowed_values: ['backend-ms', 'backend-fun', 'backend-api', 'mobile', 'library', 'infra'],
  },
  {
    property_name: 'stack',
    value_type: 'single_select',
    description: 'Stack (tecnología) del componente dentro de su dominio.',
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
