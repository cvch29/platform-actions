import { parse } from 'yaml';

import { checkEnv, checkOutput, type SecretOutput } from '@platform-actions/lib/secrets';

export { masks, render, safePath } from '@platform-actions/lib/secrets';

export interface SecretEntry {
  env: string;
  key: string;
  prefix?: string;
  keyvault?: { name?: string; names?: Record<string, string> };
  output?: SecretOutput;
}

export interface ResolvedSecret extends SecretEntry {
  vault: string;
  name: string;
}

export interface KvFile {
  apiVersion?: string;
  type?: string;
  keyvault?: { name?: string; names?: Record<string, string>; prefix?: string };
  secrets?: SecretEntry[];
}

export interface KvPlan {
  vaults: string[];
  secrets: ResolvedSecret[];
}

const KV_SECRET = /^[0-9A-Za-z-]{1,127}$/;
const KEY = /^[0-9A-Za-z]+(-[0-9A-Za-z]+)*$/;
const KV_NAME = /^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/;
const PREFIX = /^[0-9A-Za-z]+(-{1,2}[0-9A-Za-z]+)*$/;
export const SEPARATOR = '--';
export const MAX_VAULTS = 6;

export function secretName(prefix: string, key: string): string {
  return prefix ? `${prefix}${SEPARATOR}${key}` : key;
}

function checkPrefix(prefix: unknown, where: string): string {
  if (prefix === undefined || prefix === '') return '';
  if (typeof prefix !== 'string' || !PREFIX.test(prefix))
    throw new Error(
      `${where}: prefix "${String(prefix)}" inválido (letras, números y guiones; niveles separados por --)`,
    );
  return prefix;
}

export function parseKvFile(text: string, file: string): KvFile {
  const doc = (parse(text) ?? {}) as unknown;
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error(`${file}: el YAML debe ser un objeto`);
  const cfg = doc as KvFile;
  if (cfg.apiVersion !== undefined && cfg.apiVersion !== 'platform/v1')
    throw new Error(`${file}: apiVersion ${cfg.apiVersion} no soportada (platform/v1)`);
  if (cfg.secrets !== undefined && !Array.isArray(cfg.secrets)) throw new Error(`${file}: secrets debe ser una lista`);
  return cfg;
}

function checkEntry(s: SecretEntry, file: string): void {
  if (!s || typeof s !== 'object') throw new Error(`${file}: cada secreto debe ser un objeto { env, key, output? }`);
  checkEnv(s.env, file);
  if (typeof s.key !== 'string' || !KV_SECRET.test(s.key))
    throw new Error(
      `${file}: ${s.env}: key "${String(s.key)}" no es un nombre de secreto de Key Vault (letras, números y guiones)`,
    );
  if (!KEY.test(s.key))
    throw new Error(
      `${file}: ${s.env}: key "${s.key}" no puede empezar ni terminar en guion ni tener -- (separa el prefijo)`,
    );
  checkOutput(s.output, `${file}: ${s.env}`);
}

function checkVault(vault: string, where: string): string {
  if (!KV_NAME.test(vault)) throw new Error(`${where}: nombre de Key Vault inválido: ${vault}`);
  return vault;
}

export function plan(files: { file: string; config: KvFile }[], environment: string, fallback = ''): KvPlan {
  let inherited = fallback ? checkVault(fallback, 'key-vault') : '';
  let prefix = '';
  const secrets = new Map<string, ResolvedSecret>();
  for (const { file, config } of files) {
    const own = config.keyvault?.names?.[environment] ?? config.keyvault?.name;
    if (own) inherited = checkVault(own, file);
    if (config.keyvault?.prefix !== undefined) prefix = checkPrefix(config.keyvault.prefix, `${file}: keyvault`);
    for (const s of config.secrets ?? []) {
      checkEntry(s, file);
      const mine = s.keyvault?.names?.[environment] ?? s.keyvault?.name;
      if (s.keyvault !== undefined && !mine)
        throw new Error(`${file}: ${s.env}: keyvault no declara names.${environment} ni name`);
      const vault = mine ? checkVault(mine, `${file}: ${s.env}`) : inherited;
      if (!vault)
        throw new Error(`${file}: ${s.env}: ningún archivo declara keyvault.names.${environment} ni keyvault.name`);
      const p = s.prefix !== undefined ? checkPrefix(s.prefix, `${file}: ${s.env}`) : prefix;
      const full = secretName(p, s.key);
      if (!KV_SECRET.test(full)) throw new Error(`${file}: ${s.env}: ${full} supera 127 caracteres`);
      secrets.delete(s.env);
      secrets.set(s.env, { ...s, name: full, vault });
    }
  }
  const list = [...secrets.values()];
  const vaults = [...new Set(list.map((s) => s.vault))];
  if (vaults.length > MAX_VAULTS)
    throw new Error(`Se resolvieron ${vaults.length} Key Vaults (${vaults.join(', ')}); el máximo es ${MAX_VAULTS}`);
  return { vaults, secrets: list };
}

export type AzError = 'secret-missing' | 'vault-missing' | 'forbidden' | 'other';

export function classifyAzError(stderr: string): AzError {
  if (
    /Failed to resolve|Name or service not known|nodename nor servname|NameResolutionError|getaddrinfo|VaultNotFound/i.test(
      stderr,
    )
  )
    return 'vault-missing';
  if (
    /Forbidden|ForbiddenByRbac|AuthorizationFailed|not authorized|does not have secrets get permission|\(403\)/i.test(
      stderr,
    )
  )
    return 'forbidden';
  if (/SecretNotFound|not found/i.test(stderr)) return 'secret-missing';
  return 'other';
}
