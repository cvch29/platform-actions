import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as core from '@actions/core';
import { stringify } from 'yaml';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, type GitHub } from '@platform-actions/lib/github';
import { choice, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';
import { diffVars, parseVars, SCOPE_FILE, type Change, type Vars } from '@platform-actions/lib/repo-vars';

const BASE_ENVS = ['dev', 'qa', 'prod'];

async function currentVars(gh: GitHub, owner: string, repo: string, scope: string): Promise<Vars> {
  const list =
    scope === 'repo'
      ? await gh.paginate(gh.rest.actions.listRepoVariables, { owner, repo, per_page: 30 })
      : await gh.paginate(gh.rest.actions.listEnvironmentVariables, {
          owner,
          repo,
          environment_name: scope,
          per_page: 30,
        });
  return Object.fromEntries(list.map((v) => [v.name, v.value]));
}

async function applyChange(gh: GitHub, owner: string, repo: string, scope: string, c: Change): Promise<void> {
  const base = { owner, repo, name: c.name };
  if (scope === 'repo') {
    if (c.action === 'create') await gh.rest.actions.createRepoVariable({ ...base, value: c.value! });
    else if (c.action === 'update') await gh.rest.actions.updateRepoVariable({ ...base, value: c.value! });
    else await gh.rest.actions.deleteRepoVariable(base);
    return;
  }
  const env = { ...base, environment_name: scope };
  if (c.action === 'create') await gh.rest.actions.createEnvironmentVariable({ ...env, value: c.value! });
  else if (c.action === 'update') await gh.rest.actions.updateEnvironmentVariable({ ...env, value: c.value! });
  else await gh.rest.actions.deleteEnvironmentVariable(env);
}

async function environments(gh: GitHub, owner: string, repo: string): Promise<string[]> {
  const { data } = await gh.rest.repos.getAllEnvironments({ owner, repo, per_page: 100 });
  return (data.environments ?? []).map((e) => e.name);
}

const cell = (v = '') => (v.length > 80 ? `${v.slice(0, 77)}...` : v).replace(/\|/g, '\\|').replace(/\n/g, ' ');

async function importRepo(gh: GitHub, org: string, repo: string, dir: string): Promise<void> {
  const lines = [`### Variables actuales de ${repo}`, '', `Copia cada bloque en \`${dir}/${repo}/\` y abre un PR.`, ''];
  for (const scope of ['repo', ...(await environments(gh, org, repo))]) {
    const vars = await currentVars(gh, org, repo, scope);
    if (!Object.keys(vars).length) {
      log.skip(`${scope}: sin variables`);
      continue;
    }
    const sorted = Object.fromEntries(Object.entries(vars).sort(([a], [b]) => a.localeCompare(b)));
    lines.push(`\`${dir}/${repo}/${scope}.yml\``, '', '```yaml', stringify(sorted).trimEnd(), '```', '');
    log.ok(`${scope}: ${Object.keys(vars).length} variables`);
  }
  await core.summary.addRaw(lines.join('\n')).write();
}

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const dir = str('directory', { required: true, pattern: /^[A-Za-z0-9._/-]+$/ });
  const only = str('repository', { pattern: RX.repoName });
  const mode = choice('mode', ['plan', 'apply', 'import'] as const);
  const gh = client(str('token', { required: true }));

  if (mode === 'import') {
    if (!only) fail('import necesita repository');
    if (!(await exists(gh.rest.repos.get({ owner: org, repo: only })))) fail(`No existe ${org}/${only}`);
    return importRepo(gh, org, only, dir);
  }

  if (!existsSync(dir)) fail(`No existe la carpeta ${dir}`);
  const repos = only
    ? [only]
    : readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
  if (only && !existsSync(join(dir, only))) fail(`No existe ${dir}/${only}`);

  const rows: string[] = [];
  let total = 0;
  for (const repo of repos.filter((r) => r.startsWith('_'))) {
    for (const f of readdirSync(join(dir, repo), { recursive: true, withFileTypes: true }))
      if (f.isFile() && f.name.endsWith('.yml'))
        parseVars(readFileSync(join(f.parentPath, f.name), 'utf8'), join(f.parentPath, f.name));
    log.skip(`${dir}/${repo}: ejemplos, solo se valida el formato`);
  }
  for (const repo of repos.filter((r) => !r.startsWith('_'))) {
    if (!RX.repoName.test(repo)) fail(`${dir}/${repo}: nombre de repositorio inválido`);
    if (!(await exists(gh.rest.repos.get({ owner: org, repo })))) fail(`${dir}/${repo}: no existe ${org}/${repo}`);
    const files = readdirSync(join(dir, repo));
    const fileScopes = files.map((f) => {
      const m = SCOPE_FILE.exec(f);
      if (!m) fail(`${dir}/${repo}/${f}: solo se aceptan repo.yml y <environment>.yml`);
      return m[1]!;
    });
    const envs = await environments(gh, org, repo);
    for (const scope of ['repo', ...new Set([...BASE_ENVS, ...fileScopes.filter((s) => s !== 'repo')])]) {
      const file = join(dir, repo, `${scope}.yml`);
      const present = fileScopes.includes(scope);
      if (scope !== 'repo' && !envs.includes(scope)) {
        if (present) fail(`${file}: ${repo} no tiene el environment ${scope} (créalo con github-repo-environments)`);
        log.skip(`${repo} · ${scope}: sin environment`);
        continue;
      }
      const desired = present ? parseVars(readFileSync(file, 'utf8'), file) : {};
      const changes = diffVars(await currentVars(gh, org, repo, scope), desired);
      if (!changes.length) {
        log.ok(`${repo} · ${scope}: sin cambios`);
        continue;
      }
      for (const c of changes) {
        if (mode === 'apply') await applyChange(gh, org, repo, scope, c);
        log.info(`${repo} · ${scope}: ${c.action} ${c.name}`);
        rows.push(`| ${repo} | ${scope} | ${c.name} | ${c.action} | ${cell(c.value)} |`);
      }
      total += changes.length;
    }
  }

  core.setOutput('changes', String(total));
  const title = mode === 'apply' ? 'Variables aplicadas' : 'Plan de variables';
  const body = rows.length
    ? ['| Repo | Alcance | Variable | Cambio | Valor |', '|---|---|---|---|---|', ...rows].join('\n')
    : 'Sin cambios: los repositorios ya coinciden con la carpeta.';
  await core.summary.addRaw(`### ${title}\n\n${body}\n`).write();
}

run(main);
