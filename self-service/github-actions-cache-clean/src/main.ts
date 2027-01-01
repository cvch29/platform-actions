import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { bool, int, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { mb, normalizeRef, select, type Cache } from './select.js';

const SHOWN = 50;

async function main(): Promise<void> {
  const owner = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  const prefix = str('key-prefix', { pattern: /^[\w.:/+=@-]{1,512}$/, message: 'key-prefix inválido' });
  let ref: string;
  try {
    ref = normalizeRef(str('ref'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const unusedDays = int('unused-days', 0, 90);
  const dryRun = bool('dry-run');
  const gh = client(str('token', { required: true }));

  let all: Cache[];
  try {
    all = await gh.paginate(gh.rest.actions.getActionsCacheList, {
      owner,
      repo,
      per_page: 100,
      ...(prefix ? { key: prefix } : {}),
      ...(ref ? { ref } : {}),
    });
  } catch (e) {
    fail(`No se pudieron listar las cachés de ${owner}/${repo}: ${message(e)} (¿token con actions write?)`);
  }
  const targets = select(all, unusedDays, new Date());
  const filters = [
    prefix ? `key empieza con \`${prefix}\`` : '',
    ref ? `ref \`${ref}\`` : '',
    unusedDays ? `sin uso hace ${unusedDays}+ días` : '',
  ].filter(Boolean);
  core.info(`${owner}/${repo}: ${all.length} caché(s) con los filtros de la API, ${targets.length} a borrar`);

  let deleted = 0;
  let freed = 0;
  const failed: string[] = [];
  for (const c of targets) {
    if (!dryRun) {
      try {
        await gh.rest.actions.deleteActionsCacheById({ owner, repo, cache_id: c.id! });
      } catch (e) {
        failed.push(`${c.key} (${message(e)})`);
        continue;
      }
    }
    deleted++;
    freed += c.size_in_bytes ?? 0;
    core.info(`  ${dryRun ? '[dry-run] ' : ''}${c.key} · ${c.ref} · ${mb(c.size_in_bytes ?? 0)} MB`);
  }
  for (const f of failed) log.warn(`No se pudo borrar la caché ${f}`);

  core.setOutput('deleted', String(deleted));
  core.setOutput('freed-mb', mb(freed));
  const verb = dryRun ? 'se borrarían' : 'borradas';
  const s = core.summary
    .addHeading(`${dryRun ? '[dry-run] ' : ''}Caché de GitHub Actions · <code>${repo}</code>`, 3)
    .addRaw(
      `${deleted} caché(s) ${verb} · ${mb(freed)} MB${filters.length ? ` · filtros: ${filters.join(', ')}` : ' · sin filtros (todas)'}`,
      true,
    );
  if (targets.length)
    s.addTable([
      [
        { data: 'Key', header: true },
        { data: 'Ref', header: true },
        { data: 'MB', header: true },
        { data: 'Último uso', header: true },
      ],
      ...targets
        .slice(0, SHOWN)
        .map((c) => [c.key ?? '', c.ref ?? '', mb(c.size_in_bytes ?? 0), (c.last_accessed_at ?? '').slice(0, 10)]),
    ]);
  if (targets.length > SHOWN) s.addRaw(`… y ${targets.length - SHOWN} más (ver el log)`, true);
  await s.write();
  if (failed.length) fail(`${failed.length} caché(s) no se pudieron borrar`);
}

run(main);
