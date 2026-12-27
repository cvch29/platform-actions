import * as core from '@actions/core';

import { fail, run, sleep } from '@platform-actions/lib/action';
import { client, exists, fileAt, message, orNull } from '@platform-actions/lib/github';
import { bool, choice, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { unidadTeams } from '@platform-actions/lib/teams';

const STACKS = {
  'backend-ms': ['java', 'nodejs', 'golang'],
  'backend-fun': ['python'],
  'backend-api': ['openapi'],
  mobile: ['android', 'ios', 'react-native'],
  library: ['maven', 'gradle', 'npm', 'android', 'ios'],
  infra: ['terraform', 'none'],
} as const;

async function main(): Promise<void> {
  const adopt = bool('adopt');
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', {
    required: true,
    pattern: adopt ? RX.repoName : /^[a-z][a-z0-9-]{1,48}[a-z0-9]$/,
    message: adopt ? 'repository inválido' : 'repository inválido (kebab-case, 3-50)',
  });
  if (repo.startsWith('platform-')) fail('El prefijo platform- está reservado a DevSecOps');
  const description = core.getInput('description');
  if ((!adopt || description) && !/^[\x20-\x7E -￿]{10,200}$/.test(description))
    fail('description: 10-200 caracteres imprimibles');
  const visibility = core.getInput('visibility');
  if (!['internal', 'private'].includes(visibility) && !(adopt && !visibility))
    fail('visibility debe ser internal|private');
  const template = str('template-repository', { pattern: RX.repoFull });
  const unidad = str('unidad', { required: true, pattern: RX.kebab, message: 'unidad/equipo inválidos' });
  const equipo = str('equipo', { required: true, pattern: RX.kebab, message: 'unidad/equipo inválidos' });
  const proyecto = str('proyecto', { pattern: RX.kebab, message: 'proyecto inválido (kebab-case)' });
  const dominio = choice('dominio', Object.keys(STACKS) as (keyof typeof STACKS)[]);
  const stack = choice('stack', STACKS[dominio]);
  const branching = choice('branching-strategy', ['tbd', 'gitflow'] as const);
  const admin = str('admin-team', { required: true, pattern: RX.team });
  const security = str('security-team', { required: true, pattern: RX.team });
  const operator = str('operator-team', { required: true, pattern: RX.team });
  const gh = client(str('token', { required: true }));

  let created = false;
  if (await exists(gh.rest.repos.get({ owner: org, repo }))) {
    const own = await repoOwnership(gh, org, repo);
    const owner = own.unidad && own.equipo ? `${own.unidad}/${own.equipo}` : '';
    const mine = `${unidad}/${equipo}`;
    if (owner === mine) core.notice(`${repo} ya existe y es de ${mine}: se reconcilia la configuración`);
    else if (!owner && adopt) core.notice(`${repo} no declaraba dueño: se adopta para ${mine}`);
    else if (!owner)
      fail(`${org}/${repo} ya existe y no tiene dueño: regularízalo con github-repo-adopt (equipo de plataforma)`);
    else fail(`${org}/${repo} ya existe y pertenece a ${owner}, no a ${mine} (la reasignación no es self-service)`);
  } else if (adopt) fail(`adopt: no existe ${org}/${repo}`);
  else if (template) {
    const [tOwner, tRepo] = template.split('/') as [string, string];
    if (!(await orNull(gh.rest.repos.get({ owner: tOwner, repo: tRepo })))?.is_template)
      fail(`${template} no existe o no está marcado como template`);
    await gh.rest.repos.createUsingTemplate({
      template_owner: tOwner,
      template_repo: tRepo,
      owner: org,
      name: repo,
      description,
      private: true,
      include_all_branches: false,
    });
    created = true;
    for (let i = 0; i < 30; i++) {
      const r = await orNull(gh.rest.repos.get({ owner: org, repo }));
      if (r && (await exists(gh.rest.repos.getBranch({ owner: org, repo, branch: r.default_branch })))) break;
      await sleep(2000);
    }
  } else {
    await gh.rest.repos.createInOrg({
      org,
      name: repo,
      description,
      visibility: visibility as never,
      auto_init: true,
    });
    created = true;
  }
  core.setOutput('url', `https://github.com/${org}/${repo}`);
  core.setOutput('created', String(created));

  await gh.rest.repos.update({
    owner: org,
    repo,
    ...(visibility ? { visibility: visibility as never } : {}),
    ...(description ? { description } : {}),
    has_wiki: false,
    has_projects: false,
    allow_merge_commit: false,
    allow_rebase_merge: false,
    allow_squash_merge: true,
    squash_merge_commit_title: 'PR_TITLE',
    squash_merge_commit_message: 'PR_BODY',
    delete_branch_on_merge: true,
    allow_auto_merge: true,
    web_commit_signoff_required: true,
  });
  await gh.rest.repos
    .update({
      owner: org,
      repo,
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    })
    .catch(() => core.warning('No se pudo activar secret scanning / push protection (¿licencia GHAS?)'));
  await gh.rest.repos
    .enableVulnerabilityAlerts({ owner: org, repo })
    .catch(() => core.warning('No se pudieron activar las alertas de Dependabot'));

  const props = { unidad, equipo, proyecto: proyecto || null, dominio, stack, branching };
  try {
    await gh.request('PATCH /repos/{owner}/{repo}/properties/values', {
      owner: org,
      repo,
      properties: Object.entries(props).map(([property_name, value]) => ({ property_name, value })),
    } as never);
  } catch (e) {
    fail(
      `No se pudieron fijar las custom properties (definirlas en la organización: unidad, equipo, proyecto, dominio, stack, branching): ${message(e)}`,
    );
  }
  await gh.rest.repos.replaceAllTopics({
    owner: org,
    repo,
    names: [`unidad-${unidad}`, `equipo-${equipo}`, `dominio-${dominio}`, `stack-${stack}`, `branching-${branching}`],
  });

  const t = unidadTeams(unidad);
  const access = [
    [t.dev, 'push'],
    [t.lt, 'push'],
    [t.qa, 'push'],
    [security, 'push'],
    [operator, 'pull'],
    [admin, 'admin'],
  ] as const;
  for (const [team, permission] of access) {
    if (!(await exists(gh.rest.teams.getByName({ org, team_slug: team }))))
      fail(`No existe el equipo ${team} (crear los equipos de la unidad con github-team-create)`);
    await gh.rest.teams.addOrUpdateRepoPermissionsInOrg({ org, team_slug: team, owner: org, repo, permission });
  }
  for (const legacy of await gh.paginate(gh.rest.repos.listTeams, { owner: org, repo, per_page: 100 }))
    if (/^(tribu|squad)-/.test(legacy.slug)) {
      await gh.rest.teams.removeRepoInOrg({ org, team_slug: legacy.slug, owner: org, repo });
      core.notice(`Acceso del equipo jerárquico ${legacy.slug} retirado (modelo por rol)`);
    }

  const sq = `@${org}/${t.lt}`,
    pl = `@${org}/${admin}`;
  const content = [
    `# Generado por platform-selfservice (unidad ${unidad} · equipo ${equipo}). Cambios vía PR con aprobación de plataforma.`,
    `*                   ${sq}`,
    `/.github/           ${pl}`,
    `/renovate.json      ${pl}`,
    `/.gitleaks.toml     ${pl}`,
    `/.gitleaksignore    ${pl}`,
    `/Dockerfile         ${pl} ${sq}`,
    `/helm/              ${pl} ${sq}`,
    '',
  ].join('\n');
  const branch = (await gh.rest.repos.get({ owner: org, repo })).data.default_branch;
  const path = '.github/CODEOWNERS';
  if ((await fileAt(gh, org, repo, path, branch)) === content) return core.info('CODEOWNERS sin cambios');
  const cur = await orNull(gh.rest.repos.getContent({ owner: org, repo, path, ref: branch }));
  const sha = cur && !Array.isArray(cur) ? cur.sha : undefined;
  await gh.rest.repos
    .createOrUpdateFileContents({
      owner: org,
      repo,
      path,
      branch,
      message: 'chore(repo): codeowners de plataforma',
      content: Buffer.from(content).toString('base64'),
      ...(sha ? { sha } : {}),
    })
    .catch(() => core.warning('No se pudo escribir CODEOWNERS (¿rama protegida por un ruleset previo?)'));
}

run(main);
