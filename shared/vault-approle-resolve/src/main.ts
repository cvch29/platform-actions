import { existsSync, readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { parseVaultCatalog, resolveVaultKey } from '@platform-actions/lib/vault-secrets';

async function main(): Promise<void> {
  const file = str('catalog', { required: true });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  let props: Record<string, unknown>;
  try {
    props = JSON.parse(str('properties', { required: true })) as Record<string, unknown>;
  } catch {
    fail('properties no es un JSON válido');
  }
  if (!existsSync(file)) fail(`No existe el catálogo ${file}`);
  const res = resolveVaultKey(parseVaultCatalog(readFileSync(file, 'utf8'), file), repo, props);
  if ('error' in res) fail(`AppRole de Vault: ${res.error}`);
  core.setOutput('key', res.key);
  log.ok(`AppRole de Vault ${res.key} (${res.reason}): <DEV|QA|PROD>_${res.key}_VAULT_ROLE_ID / _VAULT_SECRET_ID`);
}

run(main);
