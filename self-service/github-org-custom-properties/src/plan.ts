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
    property_name: 'cp_vertical',
    value_type: 'single_select',
    description:
      'Vertical dueña: tribu de negocio o CoE (platform-infrastructure/catalog/verticales.json). Va en el subject OIDC.',
    allowed_values: [
      'tribu-canales-digitales',
      'tribu-canales-tradicionales',
      'tribu-datos',
      'coe-ing-ia',
      'coe-cloud',
    ],
  },
  {
    property_name: 'cp_squad',
    value_type: 'single_select',
    description: 'Squad dueño dentro de la vertical. Excluyente con cp_team. Va en el subject OIDC.',
    allowed_values: ['cash', 'bifrost', 'wetransfer', 'intiverso', 'urpipro'],
  },
  {
    property_name: 'cp_team',
    value_type: 'single_select',
    description:
      'Team dueño dentro de la vertical (CoE o equipos transversales). Excluyente con cp_squad. Va en el subject OIDC.',
    allowed_values: ['apificacion'],
  },
  {
    property_name: 'cp_technology',
    value_type: 'single_select',
    description:
      'Tecnología del componente: elige el stack del pipeline y la identidad de Azure (platform-infrastructure/catalog/tecnologias.json). El dominio sale del prefijo del repo (ms-, fun-, api-, app-, lib-, db-).',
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
    property_name: 'cp_sonar_quality_gate',
    value_type: 'single_select',
    description:
      'Quality Gate de SonarQube que quality/sonar-scan asigna al proyecto (opcional; sin valor = mantiene el actual).',
    allowed_values: ['QG-Mobile', 'QG_Backend'],
  },
  {
    property_name: 'proyecto',
    value_type: 'string',
    description: 'Proyecto (opcional, informativo): no interviene en identidades ni permisos.',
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
