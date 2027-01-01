import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, exists, orNull, tolerant, type GitHub } from '@platform-actions/lib/github';
import { list, RX, str } from '@platform-actions/lib/inputs';
import { DOMAIN_PREFIXES, ownershipOf, repoProperties, TECHNOLOGIES } from '@platform-actions/lib/ownership';
import { expandReviewers, parseReviewers } from '@platform-actions/lib/reviewers';

type Row = [string, string, string];

async function paginateNames(
  gh: GitHub,
  route: string,
  key: string,
  params: Record<string, unknown>,
): Promise<Set<string>> {
  const paginate = gh.paginate as unknown as (
    r: string,
    p: object,
    map: (res: { data: unknown }) => unknown[],
  ) => Promise<{ name: string }[]>;
  const items = await paginate(
    route,
    { ...params, per_page: 100 },
    (r) => (r.data as Record<string, { name: string }[]>)[key] ?? (r.data as { name: string }[]),
  );
  return new Set(items.map((i) => i.name));
}

async function main(): Promise<void> {
  const org = str('organization', {
    required: true,
    pattern: /^[A-Za-z0-9-]{1,39}$/,
    message: 'organization inválida',
  });
  const name = str('repository', { required: true, pattern: RX.repoName });
  const bypassIds = list(str('release-bypass-app-ids'));
  const bypassApps = bypassIds.length ? [] : list(str('release-bypass-apps'));
  const teamsAlways = [...new Set(list(str('bypass-teams-always')))];
  const teamsPr = [...new Set(list(str('bypass-teams-pr')))].filter((t) => !teamsAlways.includes(t));
  const reviewerInput = parseReviewers(str('required-reviewers'));
  const gh = client(str('token', { required: true }));
  const R = { owner: org, repo: name };
  const rows: Row[] = [];
  let errors = 0,
    warnings = 0;
  const ok = (k: string, v: string) => rows.push(['✅', k, v]);
  const warn = (k: string, v: string) => {
    rows.push(['⚠️', k, v]);
    warnings++;
    core.warning(`${k}: ${v}`);
  };
  const bad = (k: string, v: string) => {
    rows.push(['❌', k, v]);
    errors++;
    core.error(`${k}: ${v}`);
  };
  const names = async (route: string, key: string, params: Record<string, unknown> = {}) =>
    tolerant(paginateNames(gh, route, key, { ...R, ...params }), new Set<string>());

  const info =
    (await orNull(gh.rest.repos.get(R))) ?? fail(`No existe ${org}/${name} o la App no está instalada en él`);

  const props = await repoProperties(gh, org, name);
  const own = ownershipOf(name, props);
  for (const p of ['cp_vertical', 'cp_technology'])
    props[p] ? ok(`property \`${p}\``, props[p]!) : bad(`property \`${p}\``, 'sin valor (github-repo-create la fija)');
  if (props.cp_squad && props.cp_team) bad('property `cp_squad` / `cp_team`', 'tiene las dos: deben ser excluyentes');
  else if (own.grupo) ok(`property \`cp_${own.grupoTipo}\``, own.grupo);
  else bad('property `cp_squad` / `cp_team`', 'sin valor (github-repo-create la fija)');
  for (const p of [
    'unidad',
    'equipo',
    'dominio',
    'stack',
    'proyecto',
    'sonar_quality_gate',
    'property_sonar_quality_gate',
  ])
    if (props[p]) warn(`property \`${p}\``, 'propiedad del modelo anterior: ya no la lee la plataforma');
  const dominio = own.dominio;
  if (!dominio) bad('dominio', `el nombre no tiene un prefijo conocido (${DOMAIN_PREFIXES.map(([p]) => p).join(' ')})`);
  else if (props.cp_technology && !(TECHNOLOGIES[dominio] ?? []).includes(props.cp_technology))
    bad(
      'dominio',
      `${dominio}: cp_technology ${props.cp_technology} no es válida (${(TECHNOLOGIES[dominio] ?? []).join(' | ')})`,
    );
  else ok('dominio', `${dominio} (prefijo del nombre)`);

  if (info.allow_auto_merge) ok('Allow auto-merge', 'activo');
  else bad('Allow auto-merge', 'desactivado: los PRs de cherry-pick y release-cut quedan esperando merge manual');

  const secrets = new Set([
    ...(await names('GET /repos/{owner}/{repo}/actions/secrets', 'secrets')),
    ...(await names('GET /repos/{owner}/{repo}/actions/organization-secrets', 'secrets')),
  ]);
  if (!secrets.size)
    warn('Secretos', 'no se pudieron listar (permiso secrets read de la App) o el repo no tiene ninguno');
  const required = [
    'PLATFORM_APP_PRIVATE_KEY',
    'SONAR_TOKEN',
    'AZURE_TENANT_ID',
    ...(['mobile', 'library'].includes(dominio)
      ? []
      : ['AZURE_SUBSCRIPTION_ID_NONPROD', 'AZURE_CLIENT_ID_CI', 'AZURE_CLIENT_ID_DEV', 'AZURE_CLIENT_ID_QA']),
  ];
  for (const s of required)
    secrets.has(s)
      ? ok(`secret \`${s}\``, 'disponible')
      : bad(`secret \`${s}\``, 'falta (repo u org con el repo habilitado)');
  for (const s of ['ARTIFACT_USERNAME', 'ARTIFACT_PASSWORD'])
    secrets.has(s) ? ok(`secret \`${s}\``, 'disponible') : warn(`secret \`${s}\``, 'no disponible (opcional)');

  const vars = new Map<string, string>();
  for (const route of [
    'GET /repos/{owner}/{repo}/actions/organization-variables',
    'GET /repos/{owner}/{repo}/actions/variables',
  ])
    for (const v of await tolerant(
      gh.paginate(route, { ...R, per_page: 30 }) as Promise<{ name: string; value: string }[]>,
      [],
    ))
      vars.set(v.name, v.value);
  const clientId = vars.get('PLATFORM_APP_CLIENT_ID') ?? '';
  if (/^Iv[0-9A-Za-z.]{6,40}$/.test(clientId)) ok('var `PLATFORM_APP_CLIENT_ID`', clientId);
  else if (clientId)
    bad(
      'var `PLATFORM_APP_CLIENT_ID`',
      `formato inválido (${clientId.length} caracteres): debe ser el Client ID (Iv…)`,
    );
  else bad('var `PLATFORM_APP_CLIENT_ID`', 'falta');
  for (const [v, repo, def] of [
    ['PLATFORM_CHARTS_REF', 'platform-charts', 'v2.2.0'],
    ['PLATFORM_TESTING_REF', 'platform-testing-automation', 'v3.0.0'],
    ['PLATFORM_CHAOS_REF', 'platform-chaos-engineering', 'v2.0.0'],
  ] as const) {
    const ref = vars.get(v) || def;
    if (await tolerant(exists(gh.rest.repos.getCommit({ owner: org, repo, ref })), false))
      ok(`var \`${v}\``, `${ref} (existe en ${repo})`);
    else if (!vars.get(v))
      bad(
        `var \`${v}\``,
        `sin definir y el default ${ref} no existe en ${org}/${repo}: define la variable (ej. main) o crea el tag`,
      );
    else bad(`var \`${v}\``, `${ref} no existe en ${org}/${repo}`);
  }
  for (const v of ['RUNNER_LINUX', 'ACR_LOGIN_SERVER', 'SONAR_HOST_URL'])
    if (vars.get(v)) ok(`var \`${v}\``, vars.get(v)!);

  for (const e of ['dev', 'qa', 'release-approval', 'security-approval', 'prod', 'prod-approval']) {
    const env = await tolerant(orNull(gh.rest.repos.getEnvironment({ ...R, environment_name: e })), null);
    if (!env) {
      bad(`environment \`${e}\``, 'no existe (github-repo-environments lo crea)');
      continue;
    }
    const reviewers = (env.protection_rules ?? []).some((r) => r.type === 'required_reviewers');
    const envSecrets = [
      ...(await names('GET /repos/{owner}/{repo}/environments/{environment_name}/secrets', 'secrets', {
        environment_name: e,
      })),
    ];
    ok(
      `environment \`${e}\``,
      `reviewers: ${reviewers ? 'sí' : 'no'}${envSecrets.length ? ` · secrets: ${envSecrets.join(',')}` : ''}`,
    );
  }

  const rulesets = new Map(
    (
      await tolerant(
        gh
          .request('GET /repos/{owner}/{repo}/rulesets', { ...R, includes_parents: true, per_page: 100 })
          .then((r) => r.data as { id: number; name: string }[]),
        [],
      )
    ).map((r) => [r.name, r.id]),
  );
  for (const rs of ['platform-integration', 'platform-release-branches', 'platform-tags'])
    rulesets.has(rs) ? ok(`ruleset \`${rs}\``, 'activo') : bad(`ruleset \`${rs}\``, 'no existe (re-proteger el repo)');
  const releaseId = rulesets.get('platform-release-branches');
  if (releaseId && (bypassApps.length || bypassIds.length)) {
    const actors = await tolerant(
      gh.rest.repos.getRepoRuleset({ ...R, ruleset_id: releaseId }).then((r) => r.data.bypass_actors ?? null),
      null,
    );
    for (const id of bypassIds) {
      const key = `bypass App ID \`${id}\` en release/*`;
      if (!actors) warn(key, 'no se pudo leer el ruleset (requiere administration read)');
      else if (actors.some((a) => a.actor_type === 'Integration' && a.actor_id === +id))
        ok(key, 'sí (cherry-pick sin conflictos directo)');
      else warn(key, 'no: el cherry-pick sin conflictos abrirá un PR (re-proteger el repo)');
    }
    for (const app_slug of bypassApps) {
      const app = await tolerant(orNull(gh.rest.apps.getBySlug({ app_slug })), null);
      const key = `bypass \`${app_slug}\` en release/*`;
      if (!app) warn(key, 'la App no existe o no es visible');
      else if (!actors) warn(key, 'no se pudo leer el ruleset (requiere administration read)');
      else if (actors.some((a) => a.actor_type === 'Integration' && a.actor_id === app.id))
        ok(key, 'sí (cherry-pick sin conflictos directo)');
      else warn(key, 'no: el cherry-pick sin conflictos abrirá un PR (re-proteger el repo)');
    }
  }
  const expectedTeams = new Map<number, { slug: string; mode: string }>();
  for (const [teams, mode] of [
    [teamsAlways, 'always'],
    [teamsPr, 'pull_request'],
  ] as const)
    for (const slug of teams) {
      const team = await tolerant(orNull(gh.rest.teams.getByName({ org, team_slug: slug })), null);
      if (team) expectedTeams.set(team.id, { slug, mode });
      else warn(`bypass \`${slug}\``, 'el equipo no existe o no es visible');
    }
  const declaredApps = new Set(bypassIds.map(Number));
  for (const app_slug of bypassApps) {
    const app = await tolerant(orNull(gh.rest.apps.getBySlug({ app_slug })), null);
    if (app) declaredApps.add(app.id);
  }
  for (const rs of ['platform-integration', 'platform-release-branches', 'platform-tags']) {
    const id = rulesets.get(rs);
    if (!id) continue;
    const actors = await tolerant(
      gh.rest.repos.getRepoRuleset({ ...R, ruleset_id: id }).then((r) => r.data.bypass_actors ?? []),
      null,
    );
    if (!actors) {
      warn(`bypass en \`${rs}\``, 'no se pudo leer el ruleset (requiere administration read)');
      continue;
    }
    if (rs !== 'platform-tags')
      for (const [tid, e] of expectedTeams) {
        const key = `bypass \`${e.slug}\` en \`${rs}\``;
        const a = actors.find((x) => x.actor_type === 'Team' && x.actor_id === tid);
        if (!a) warn(key, 'no configurado (re-proteger el repo)');
        else if (a.bypass_mode !== e.mode)
          warn(key, `modo ${a.bypass_mode}, se espera ${e.mode} (re-proteger el repo)`);
        else ok(key, e.mode === 'always' ? 'push directo (break-glass)' : 'solo vía PR');
      }
    const extra = actors.filter((a) =>
      rs === 'platform-tags'
        ? true
        : a.actor_type === 'Team'
          ? !expectedTeams.has(a.actor_id ?? -1)
          : !(
              rs === 'platform-release-branches' &&
              a.actor_type === 'Integration' &&
              declaredApps.has(a.actor_id ?? -1)
            ),
    );
    if (extra.length)
      warn(
        `bypass no declarado en \`${rs}\``,
        `${extra.map((a) => `${a.actor_type} ${a.actor_id ?? ''} (${a.bypass_mode})`).join(', ')}: re-proteger el repo lo elimina`,
      );
  }
  const integrationId = rulesets.get('platform-integration');
  const reviewerPolicies = own.vertical ? expandReviewers(reviewerInput, own.vertical) : [];
  if (reviewerInput.length && !own.vertical)
    warn('aprobaciones por equipo', 'sin cp_vertical declarada: no se comprueban');
  if (integrationId && reviewerPolicies.length) {
    type Required = { file_patterns: string[]; minimum_approvals: number; reviewer: { id: number } };
    const current = await tolerant(
      gh.rest.repos.getRepoRuleset({ ...R, ruleset_id: integrationId }).then((r) => {
        const rule = (r.data.rules ?? []).find((x) => x.type === 'pull_request') as
          { parameters?: { required_reviewers?: Required[] } } | undefined;
        return rule?.parameters?.required_reviewers ?? [];
      }),
      null,
    );
    for (const p of reviewerPolicies) {
      const key = `aprobación de \`${p.team}\` en PRs`;
      const team = await tolerant(orNull(gh.rest.teams.getByName({ org, team_slug: p.team })), null);
      const rule = team && current?.find((x) => x.reviewer.id === team.id);
      if (!team) warn(key, 'el equipo no existe o no es visible');
      else if (!current) warn(key, 'no se pudo leer el ruleset (requiere administration read)');
      else if (!rule) warn(key, 'no configurada: su aprobación no es obligatoria (re-proteger el repo)');
      else if (rule.minimum_approvals !== p.min || rule.file_patterns.join(',') !== p.patterns.join(','))
        warn(
          key,
          `distinta a la política (${rule.minimum_approvals}: ${rule.file_patterns.join(', ')}): re-proteger el repo`,
        );
      else ok(key, `${p.min} · ${p.patterns.join(', ')}`);
      if (
        team &&
        !(await tolerant(
          exists(gh.rest.teams.checkPermissionsForRepoInOrg({ org, team_slug: p.team, owner: org, repo: name })),
          true,
        ))
      )
        warn(`acceso de \`${p.team}\``, 'sin acceso directo al repo: no podrá aprobar');
    }
  }

  for (const l of ['cherry-pick', 'release-only'])
    (await tolerant(exists(gh.rest.issues.getLabel({ ...R, name: l })), false))
      ? ok(`label \`${l}\``, 'existe')
      : bad(`label \`${l}\``, 'no existe (re-proteger el repo)');

  const wf = await tolerant(
    gh.rest.repos
      .getContent({ ...R, path: '.github/workflows' })
      .then((r) => new Set((r.data as { name: string }[]).map((f) => f.name))),
    new Set<string>(),
  );
  for (const w of [
    'workflow-pr.yml',
    'workflow-dev.yml',
    'workflow-qa.yml',
    'workflow-prod.yml',
    'workflow-rollback.yml',
  ])
    wf.has(w)
      ? ok(`workflow \`${w}\``, 'existe')
      : (w === 'workflow-dev.yml' || (w === 'workflow-rollback.yml' && dominio === 'library') ? warn : bad)(
          `workflow \`${w}\``,
          'falta',
        );
  for (const [w, nuevo] of [
    ['pr.yml', 'workflow-pr.yml'],
    ['dev.yml', 'workflow-dev.yml'],
    ['release.yml', 'workflow-qa.yml'],
    ['workflow-release.yml', 'workflow-qa.yml'],
    ['prod.yml', 'workflow-prod.yml'],
    ['rollback.yml', 'workflow-rollback.yml'],
  ] as const)
    if (wf.has(w)) bad(`workflow \`${w}\``, `nombre anterior: renómbralo a \`${nuevo}\``);
  for (const w of [...wf].filter((n) => n.endsWith('.yaml')))
    bad(`workflow \`${w}\``, `extensión .yaml no permitida: renómbralo a \`${w.replace(/\.yaml$/, '.yml')}\``);
  for (const w of ['cherry-pick.yml', 'release-cut.yml', 'diagnostico-secrets.yml'])
    if (wf.has(w)) warn(`workflow \`${w}\``, 'ya está centralizado en platform-selfservice: se puede quitar del repo');

  await core.summary
    .addHeading(`Diagnóstico de <code>${org}/${name}</code>`, 3)
    .addRaw(`Dominio: <code>${dominio || '?'}</code> · errores: <b>${errors}</b> · avisos: ${warnings}`, true)
    .addTable([['', 'Revisión', 'Resultado'].map((data) => ({ data, header: true })), ...rows])
    .addQuote(
      'Los valores de los secretos no son legibles desde fuera del repo. Un secreto cuyo valor aparece dentro de otros valores (ej. "v") hace que GitHub descarte esos outputs ("Skip output ... may contain secret"): usa valores reales (UUID, tokens) en todos los secretos.',
    )
    .write();
  core.setOutput('errors', String(errors));
  if (errors) fail(`${errors} problema(s) de configuración en ${org}/${name} (ver el resumen del run)`);
}

run(main);
