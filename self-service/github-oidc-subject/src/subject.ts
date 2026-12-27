export const CLAIM_KEYS = [
  'repository_owner_id',
  'repo_property_unidad',
  'repo_property_equipo',
  'repo_property_dominio',
  'repo_property_stack',
  'environment',
] as const;

export interface Template {
  use_default: boolean;
  include_claim_keys?: string[] | null;
}

export const desired = (): Template => ({ use_default: false, include_claim_keys: [...CLAIM_KEYS] });

export function compliant(t: Template | null): boolean {
  return !!t && !t.use_default && JSON.stringify(t.include_claim_keys ?? []) === JSON.stringify(CLAIM_KEYS);
}

export function describe(t: Template | null): string {
  if (!t || t.use_default) return 'por defecto (repo:<org>/<repo>:...)';
  return (t.include_claim_keys ?? []).join(', ') || 'sin claves';
}
