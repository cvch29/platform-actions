import * as core from '@actions/core';

import { fail } from './action.js';

export const RX = {
  org: /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/,
  repoName: /^[A-Za-z0-9_.-]{1,100}$/,
  repoFull: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,
  team: /^[a-z0-9][a-z0-9-]*$/,
  kebab: /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/,
  service: /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/,
  branch: /^[A-Za-z0-9._/-]+$/,
  semver: /^\d+\.\d+\.\d+$/,
  finalTag: /^v\d+\.\d+\.\d+$/,
  rcTag: /^v\d+\.\d+\.\d+-rc\.\d+$/,
  sha: /^[0-9a-f]{40}$/,
  login: /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(_[A-Za-z0-9]{1,20})?(\[bot\])?$/,
  user: /^[A-Za-z0-9](-?[A-Za-z0-9]){0,38}(_[A-Za-z0-9]{1,20})?$/,
} as const;

interface StrOpts {
  pattern?: RegExp;
  required?: boolean;
  message?: string;
}

export function str(name: string, opts: StrOpts = {}): string {
  const v = core.getInput(name);
  if (!v) {
    if (opts.required) fail(opts.message ?? `Falta ${name}`);
    return '';
  }
  if (opts.pattern && !opts.pattern.test(v)) fail(opts.message ?? `${name} inválido`);
  return v;
}

export function bool(name: string): boolean {
  const v = core.getInput(name);
  if (v !== 'true' && v !== 'false') fail(`${name} debe ser true|false`);
  return v === 'true';
}

export function choice<T extends string>(name: string, values: readonly T[]): T {
  const v = core.getInput(name);
  if (!(values as readonly string[]).includes(v)) fail(`${name} debe ser ${values.join('|')}`);
  return v as T;
}

export function int(name: string, min: number, max: number): number {
  const v = core.getInput(name);
  if (!/^\d+$/.test(v) || +v < min || +v > max) fail(`${name} entre ${min} y ${max}`);
  return +v;
}

export function list(value: string): string[] {
  return [...new Set(value.split(/[\s,]+/).filter(Boolean))];
}
