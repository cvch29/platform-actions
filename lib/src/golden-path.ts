import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { fail } from './action.js';
import { DOMAIN_PREFIXES } from './ownership.js';

export function serviceOf(repo: string): string {
  const prefix = DOMAIN_PREFIXES.find(([p]) => repo.startsWith(p))?.[0] ?? '';
  return repo.slice(prefix.length);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [],
  );
}

export function renderGoldenPath(dir: string, values: Record<string, string>): Record<string, string> {
  const files = walk(dir);
  if (!files.length) fail(`El golden path ${dir} no tiene archivos`);
  const out: Record<string, string> = {};
  for (const file of files) {
    let text = readFileSync(file, 'utf8');
    for (const [key, value] of Object.entries(values)) text = text.replaceAll(`__${key}__`, value);
    const left = text.match(/__[A-Z]+__/);
    if (left) fail(`${relative(dir, file)}: placeholder sin valor ${left[0]}`);
    out[relative(dir, file)] = text;
  }
  return out;
}
