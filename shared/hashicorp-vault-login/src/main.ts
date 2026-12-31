import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { bool } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { skipTlsVerify, vaultUrl } from '@platform-actions/lib/vault';

import { loginWithRetry, missingCredentials } from './login.js';

async function main(): Promise<void> {
  const failOnError = bool('fail-on-error');
  skipTlsVerify(bool('tls-skip-verify'), log.warn);
  const roleId = core.getInput('role-id');
  const secretId = core.getInput('secret-id');
  for (const v of [roleId, secretId]) if (v) core.setSecret(v);
  core.setOutput('token', '');

  const u = vaultUrl(core.getInput('vault-url'));
  let error = 'error' in u ? u.error : missingCredentials(roleId, secretId);
  if (!error && 'url' in u) {
    core.setOutput('url', u.url);
    log.info(`Login AppRole en ${u.url}`);
    const r = await loginWithRetry(u.url, roleId, secretId, log.info);
    if ('token' in r) {
      core.setSecret(r.token);
      core.setOutput('token', r.token);
      log.ok(`Login AppRole en ${u.url}`);
      return;
    }
    error = r.error;
  }
  if (failOnError) fail(`Login en HashiCorp Vault: ${error}`);
  core.warning(`Login en HashiCorp Vault: ${error}. No se cargará ningún secreto de Vault en este paso.`);
}

run(main);
