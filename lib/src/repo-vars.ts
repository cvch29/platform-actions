import { parse } from 'yaml';

import { fail } from './action.js';

export const VAR_NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
export const SCOPE_FILE = /^([a-z][a-z0-9-]{0,39})\.yml$/;
const SECRET_LIKE = /(TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY)$/;

export type Vars = Record<string, string>;

export interface Change {
  name: string;
  action: 'create' | 'update' | 'delete';
  value?: string;
}

export function parseVars(text: string, file: string): Vars {
  const doc: unknown = parse(text, { schema: 'failsafe' }) ?? {};
  if (typeof doc !== 'object' || Array.isArray(doc)) fail(`${file}: debe ser un mapa NOMBRE: valor`);
  const out: Vars = {};
  for (const [name, value] of Object.entries(doc as Record<string, unknown>)) {
    if (!VAR_NAME.test(name) || name.startsWith('GITHUB_'))
      fail(`${file}: nombre inválido ${name} (mayúsculas, dígitos y _, sin GITHUB_)`);
    if (SECRET_LIKE.test(name)) fail(`${file}: ${name} parece un secreto: va en secrets, no en variables`);
    if (typeof value !== 'string') fail(`${file}: ${name} debe ser un texto (un JSON va entre comillas)`);
    if (!value) fail(`${file}: ${name} sin valor (GitHub no acepta variables vacías)`);
    out[name] = value;
  }
  return out;
}

export function diffVars(current: Vars, desired: Vars): Change[] {
  const names = [...new Set([...Object.keys(current), ...Object.keys(desired)])].sort();
  return names.flatMap((name): Change[] => {
    if (!(name in desired)) return [{ name, action: 'delete' }];
    if (!(name in current)) return [{ name, action: 'create', value: desired[name] }];
    return current[name] === desired[name] ? [] : [{ name, action: 'update', value: desired[name] }];
  });
}

export interface Layer {
  origin: string;
  scopes: Record<string, Vars>;
}

export interface Layered {
  vars: Vars;
  origin: Record<string, string>;
}

export function layerVars(layers: Layer[], scope: string): Layered {
  const vars: Vars = {};
  const origin: Record<string, string> = {};
  for (const l of layers)
    for (const [name, value] of Object.entries(l.scopes[scope] ?? {})) {
      vars[name] = value;
      origin[name] = l.origin;
    }
  return { vars, origin };
}

export const layerScopes = (layers: Layer[]): string[] => [
  ...new Set(layers.flatMap((l) => Object.keys(l.scopes)).filter((s) => s !== 'repo')),
];
