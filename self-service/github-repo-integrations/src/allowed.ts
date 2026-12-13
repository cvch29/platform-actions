export const ALLOWED: Record<string, RegExp> = {
  DAST_ENGINE: /^(zap|fortify-sc-dast|fortify-fod)$/,
  FORTIFY_SCDAST_SETTINGS: /^[A-Za-z0-9-]{8,64}$/,
  FORTIFY_SCDAST_POLICY: /^[A-Za-z0-9 ._-]{1,80}$/,
  FORTIFY_FOD_RELEASE: /^[A-Za-z0-9 ._:-]{1,120}$/,
  JIRA_PROJECT_KEYS: /^[A-Z][A-Z0-9]{1,9}(,[A-Z][A-Z0-9]{1,9}){0,9}$/,
  JIRA_TRANSITION_QA: /^[\p{L}\p{N} ._-]{1,60}$/u,
  JIRA_TRANSITION_PROD: /^[\p{L}\p{N} ._-]{1,60}$/u,
  DYNATRACE_ENTITY_SELECTOR: /^type\([A-Z_]+\)[A-Za-z0-9(),."{}:_ -]{0,300}$/,
  ANDROID_MIN_TARGET_SDK: /^\d{2}$/,
};

export function parseChanges(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/[\n;]/)) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf('=');
    const [name, value] = i < 0 ? [line, ''] : [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    if (i < 0) throw new Error(`"${line}": formato NOMBRE=valor`);
    const rx = Object.hasOwn(ALLOWED, name) ? ALLOWED[name] : undefined;
    if (!rx) throw new Error(`${name} no está permitida. Permitidas: ${Object.keys(ALLOWED).join(', ')}`);
    if (value && !rx.test(value)) throw new Error(`valor inválido para ${name}`);
    out.set(name, value);
  }
  if (!out.size) throw new Error('No hay cambios (NOMBRE=valor, uno por línea o separados por ;)');
  return out;
}
