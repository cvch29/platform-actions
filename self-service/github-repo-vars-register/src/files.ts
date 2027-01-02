import { parseVars, type Vars } from '@platform-actions/lib/repo-vars';

export const PLACEHOLDER = /-default-/;

export function repoVars(template: string, file: string): { vars: Vars; pending: string[] } {
  const vars = parseVars(template, file);
  return {
    vars,
    pending: Object.entries(vars)
      .filter(([, v]) => PLACEHOLDER.test(v))
      .map(([k]) => k),
  };
}

export function renderVars(vars: Vars): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v}\n`)
    .join('');
}
