export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];

const norm = (p: string) => p.replace(/^\//, '').replace(/\*\*$/, '');

export function ownersOf(content: string, pattern: string): string[] | null {
  let owners: string[] | null = null;
  for (const raw of content.split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const [p, ...o] = line.split(/\s+/);
    if (norm(p ?? '') === norm(pattern)) owners = o;
  }
  return owners;
}

export function codeownersProblems(content: string | null, org: string, platformTeam: string): string[] {
  if (content === null)
    return [`falta ${CODEOWNERS_PATHS.join(' / ')}: sin él la revisión de CODEOWNERS del ruleset no exige nada`];
  const problems: string[] = [];
  if (!ownersOf(content, '*')?.length) problems.push('no hay dueño por defecto (línea "*")');
  if (platformTeam) {
    const team = `@${org}/${platformTeam}`.toLowerCase();
    const owners = ownersOf(content, '/.github/');
    if (!owners?.some((o) => o.toLowerCase() === team))
      problems.push(`/.github/ debe tener como dueño a ${team} (cambios de pipeline con revisión de plataforma)`);
  }
  return problems;
}
