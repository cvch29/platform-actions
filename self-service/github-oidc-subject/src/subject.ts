export type Grupo = 'squad' | 'team';

export const claimKeys = (grupo: Grupo): string[] => [
  'repository_owner_id',
  'repo_property_cp_vertical',
  `repo_property_cp_${grupo}`,
  'repo_property_cp_technology',
  'environment',
];

export interface Template {
  use_default: boolean;
  include_claim_keys?: string[] | null;
}

export const desired = (grupo: Grupo): Template => ({ use_default: false, include_claim_keys: claimKeys(grupo) });

export function compliant(t: Template | null, grupo: Grupo): boolean {
  return !!t && !t.use_default && JSON.stringify(t.include_claim_keys ?? []) === JSON.stringify(claimKeys(grupo));
}

export function describe(t: Template | null): string {
  if (!t || t.use_default) return 'por defecto (repo:<org>/<repo>:...)';
  return (t.include_claim_keys ?? []).join(', ') || 'sin claves';
}
