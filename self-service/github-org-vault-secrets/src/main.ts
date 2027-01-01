import { existsSync, readFileSync } from 'node:fs';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import {
  orgSecretNames,
  parseVaultCatalog,
  resolveVaultKey,
  vaultSecretNames,
} from '@platform-actions/lib/vault-secrets';

interface RepoProps {
  repository_id: number;
  repository_name: string;
  properties: { property_name: string; value: string | string[] | null }[];
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const file = str('catalog', { required: true });
  if (!existsSync(file)) fail(`No existe el catálogo ${file}`);
  const catalog = parseVaultCatalog(readFileSync(file, 'utf8'), file);
  const dryRun = bool('dry-run');
  const gh = client(str('token', { required: true }));

  const repos = (await gh.paginate('GET /orgs/{org}/properties/values', { org, per_page: 100 })) as RepoProps[];
  const byKey = new Map<string, Map<number, string>>();
  let unassigned = 0;
  for (const r of repos) {
    const props = Object.fromEntries(r.properties.map((p) => [p.property_name, p.value]));
    const res = resolveVaultKey(catalog, r.repository_name, props);
    if ('error' in res) {
      if (res.error.startsWith('reglas ambiguas')) core.warning(res.error);
      else unassigned++;
      continue;
    }
    if (!byKey.has(res.key)) byKey.set(res.key, new Map());
    byKey.get(res.key)!.set(r.repository_id, r.repository_name);
  }
  log.info(`${repos.length} repos · ${unassigned} sin AppRole en el catálogo`);

  const keys = [...new Set([...catalog.rules.map((r) => r.key), ...Object.values(catalog.repos)])].sort();
  const existing = await orgSecretNames(gh, org);
  const rows: string[] = [];
  let total = 0;
  for (const key of keys) {
    const desired = byKey.get(key) ?? new Map<number, string>();
    for (const name of vaultSecretNames(key)) {
      const visibility = existing.get(name);
      if (!visibility) {
        core.warning(`No existe el secreto de organización ${name}`);
        continue;
      }
      if (visibility !== 'selected') {
        core.warning(`${name} debe tener visibilidad "selected repositories" (hoy: ${visibility})`);
        continue;
      }
      const current = await gh.paginate(gh.rest.actions.listSelectedReposForOrgSecret, {
        org,
        secret_name: name,
        per_page: 100,
      });
      const currentIds = new Map(current.map((r) => [r.id, r.name]));
      const add = [...desired].filter(([id]) => !currentIds.has(id)).map(([, n]) => n);
      const remove = [...currentIds].filter(([id]) => !desired.has(id)).map(([, n]) => n);
      if (!add.length && !remove.length) {
        log.ok(`${name}: ${desired.size} repos, sin cambios`);
        continue;
      }
      if (!dryRun)
        await gh.rest.actions.setSelectedReposForOrgSecret({
          org,
          secret_name: name,
          selected_repository_ids: [...desired.keys()],
        });
      log.info(`${name}: +${add.length} -${remove.length}`);
      rows.push(`| ${key} | ${name} | ${desired.size} | ${add.join(', ') || '—'} | ${remove.join(', ') || '—'} |`);
      total += add.length + remove.length;
    }
  }

  core.setOutput('changes', String(total));
  const title = dryRun ? 'Plan de secretos de Vault (dry-run)' : 'Secretos de Vault reconciliados';
  const body = rows.length
    ? ['| Clave | Secreto | Repos | Agrega | Quita |', '|---|---|---|---|---|', ...rows].join('\n')
    : 'Sin cambios: cada secreto ya es visible solo para los repos que le asigna el catálogo.';
  await core.summary.addRaw(`### ${title}\n\n${body}\n`).write();
}

run(main);
