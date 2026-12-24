import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, orNull } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';

import { merge, parseCurrent, parseFound, type Found } from './merge.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const env = choice('environment', ['dev', 'qa', 'prod'] as const);
  const name = str('variable', { required: true, pattern: /^[A-Z][A-Z0-9_]{0,99}$/ });
  let found: Found[];
  try {
    found = parseFound(core.getInput('identities', { required: true }));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const gh = client(str('token', { required: true }));

  const current = await orNull(gh.request('GET /orgs/{org}/actions/variables/{name}', { org, name }));
  const before = (current as { value?: string } | null)?.value ?? null;
  let merged: Record<string, unknown>;
  try {
    merged = merge(parseCurrent(before), env, found);
  } catch (e) {
    fail(`${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const value = JSON.stringify(merged);

  await core.summary
    .addHeading(`${name} · ${env}`, 3)
    .addTable([
      ['Clave', 'Client ID', 'Key Vault'].map((data) => ({ data, header: true })),
      ...found.map((f) => [`<code>${f.tribu}/${f.squad}/${f.dominio}/${env}</code>`, f.client_id, f.key_vault]),
    ])
    .write();

  const changed = value !== (before === null ? null : JSON.stringify(parseCurrent(before)));
  core.setOutput('changed', String(changed));
  if (!changed) return core.info(`${name} ya está al día para ${env}`);
  if (current) await gh.request('PATCH /orgs/{org}/actions/variables/{name}', { org, name, value });
  else await gh.request('POST /orgs/{org}/actions/variables', { org, name, value, visibility: 'all' });
  core.notice(`${name}: ${found.length} identidades de ${env} publicadas`);
}

run(main);
