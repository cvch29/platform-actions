const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type Variable = { placeholder: string; env: string };

export function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export function parseVariables(text: string): Variable[] {
  const out: Variable[] = [];
  const seen = new Set<string>();
  for (const line of lines(text)) {
    const [placeholder = '', env = placeholder, ...rest] = line.split('=').map((s) => s.trim());
    if (rest.length || !IDENT.test(placeholder) || !IDENT.test(env)) {
      throw new Error(`Variable inválida: "${line}" (usa NOMBRE o PLACEHOLDER=VARIABLE_DE_ENTORNO)`);
    }
    if (seen.has(placeholder)) throw new Error(`Placeholder repetido: ${placeholder}`);
    seen.add(placeholder);
    out.push({ placeholder, env });
  }
  return out;
}

export function parseCopies(text: string): Array<{ src: string; dest: string }> {
  return lines(text).map((line) => {
    const i = line.indexOf('=');
    const src = line.slice(0, i).trim();
    const dest = line.slice(i + 1).trim();
    if (i <= 0 || !src || !dest) throw new Error(`Copia inválida: "${line}" (usa origen=destino)`);
    return { src, dest };
  });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function replacePlaceholders(
  text: string,
  values: Record<string, string>,
): { text: string; counts: Record<string, number> } {
  const keys = Object.keys(values).sort((a, b) => b.length - a.length);
  const counts: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  if (!keys.length) return { text, counts };
  const rx = new RegExp(`(?<![A-Za-z0-9_])(${keys.map(escape).join('|')})(?![A-Za-z0-9_])`, 'g');
  const result = text.replace(rx, (m: string) => {
    counts[m] = (counts[m] ?? 0) + 1;
    return values[m] ?? m;
  });
  return { text: result, counts };
}

export function setProjectVersion(
  pbxproj: string,
  version: string,
  build: string,
): { text: string; marketing: number; current: number } {
  let marketing = 0;
  let current = 0;
  let text = pbxproj;
  if (version) {
    text = text.replace(/(\bMARKETING_VERSION = )[^;]*;/g, (_m, p: string) => {
      marketing++;
      return `${p}${version};`;
    });
  }
  if (build) {
    text = text.replace(/(\bCURRENT_PROJECT_VERSION = )[^;]*;/g, (_m, p: string) => {
      current++;
      return `${p}${build};`;
    });
  }
  return { text, marketing, current };
}
