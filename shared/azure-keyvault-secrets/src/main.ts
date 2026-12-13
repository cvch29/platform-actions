import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { str } from '@platform-actions/lib/inputs';

import { masks, parseMapping } from './mapping.js';

async function main(): Promise<void> {
  const vault = str('vault-name', { required: true, pattern: /^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/ });
  let mapping;
  try {
    mapping = parseMapping(core.getInput('secrets'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const out: Record<string, string> = {};
  for (const [key, secret] of mapping) {
    const r = await getExecOutput(
      'az',
      [
        'keyvault',
        'secret',
        'show',
        '--vault-name',
        vault,
        '--name',
        secret,
        '--query',
        'value',
        '-o',
        'json',
        '--only-show-errors',
      ],
      { silent: true, ignoreReturnCode: true },
    );
    if (r.exitCode !== 0)
      fail(
        `No se pudo leer ${secret} de ${vault}: ${r.stderr.trim().split('\n').pop() || 'error de az'} (¿rol Key Vault Secrets User?)`,
      );
    const value = JSON.parse(r.stdout) as string;
    for (const m of masks(value)) core.setSecret(m);
    out[key] = value;
  }
  const json = JSON.stringify(out);
  core.setSecret(json);
  core.setOutput('json', json);
  core.info(`${mapping.length} secreto(s) leídos de ${vault}: ${mapping.map(([k]) => k).join(', ')}`);
}

run(main);
