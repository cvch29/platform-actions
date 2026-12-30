import { isAbsolute, relative, resolve } from 'node:path';

export interface SecretOutput {
  type?: 'text' | 'file';
  filename?: string;
  quoted?: boolean;
  decoding?: 'base64';
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const RESERVED_PREFIX = /^(GITHUB_|RUNNER_|ACTIONS_|INPUT_|STATE_|DYLD_)/i;
const RESERVED = new Set([
  'PATH',
  'HOME',
  'SHELL',
  'BASH_ENV',
  'ENV',
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'CI',
]);

export function checkEnv(env: unknown, file: string): string {
  if (typeof env !== 'string' || !ENV_NAME.test(env)) throw new Error(`${file}: env inválido: ${String(env)}`);
  if (RESERVED_PREFIX.test(env) || RESERVED.has(env.toUpperCase()))
    throw new Error(`${file}: ${env} es un nombre reservado del runner`);
  return env;
}

export function checkOutput(o: SecretOutput | undefined, where: string): void {
  if (o === undefined) return;
  if (!o || typeof o !== 'object') throw new Error(`${where}: output debe ser un objeto`);
  if (o.type !== undefined && o.type !== 'text' && o.type !== 'file')
    throw new Error(`${where}: output.type debe ser text | file`);
  if (o.decoding !== undefined && o.decoding !== 'base64')
    throw new Error(`${where}: output.decoding solo admite base64`);
  if (o.quoted !== undefined && typeof o.quoted !== 'boolean')
    throw new Error(`${where}: output.quoted debe ser true|false`);
  if (o.type === 'file' && (typeof o.filename !== 'string' || !o.filename.trim()))
    throw new Error(`${where}: output.type file requiere filename`);
}

export function render(raw: string, output: SecretOutput | undefined): string | Buffer {
  const decoded = output?.decoding === 'base64' ? Buffer.from(raw, 'base64') : Buffer.from(raw, 'utf8');
  if (output?.type === 'file') return decoded;
  const text = decoded.toString('utf8');
  return output?.quoted ? JSON.stringify(text) : text;
}

export function safePath(workspace: string, base: string, filename: string): string {
  const root = resolve(workspace);
  const target = resolve(root, base, filename);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${filename} queda fuera del workspace`);
  return target;
}

export function masks(value: string): string[] {
  const lines = value.split(/\r?\n/).filter((l) => l.trim().length >= 4);
  return [...new Set([value, JSON.stringify(value).slice(1, -1), ...lines])].filter(Boolean);
}
