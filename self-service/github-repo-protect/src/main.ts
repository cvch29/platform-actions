import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { applyEnvironments, teamId } from '@platform-actions/lib/environments';
import { client, fileAt, orNull } from '@platform-actions/lib/github';
import { choice, int, list, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { ensureLabel } from '@platform-actions/lib/pulls';
import { expandReviewers, parseReviewers, resolveReviewers } from '@platform-actions/lib/reviewers';

import { CODEOWNERS_PATHS, codeownersProblems } from './codeowners.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const repo = str('repository', { required: true, pattern: RX.repoName });
  const branching = choice('branching-strategy', ['tbd', 'gitflow'] as const);
  const check = str('required-check', { required: true, pattern: /^[A-Za-z0-9 ./_()-]{1,100}$/ });
  const approvals = int('required-approvals', 1, 3);
  const releaseTeam = str('release-reviewers-team', { required: true, pattern: RX.team });
  const prodTeam = str('prod-reviewers-team', { required: true, pattern: RX.team });
  const platformTeam = str('platform-reviewers-team', { pattern: RX.team });
  const bypassIds = list(str('release-bypass-app-ids'));
  const bypassApps = bypassIds.length ? [] : list(str('release-bypass-apps'));
  const teamsAlways = [...new Set(list(str('bypass-teams-always')))];
  const teamsPr = [...new Set(list(str('bypass-teams-pr')))].filter((t) => !teamsAlways.includes(t));
  const reviewerInput = parseReviewers(str('required-reviewers'));
  const gh = client(str('token', { required: true }));
  for (const t of [...teamsPr, ...teamsAlways])
    if (!RX.team.test(t)) fail(`bypass-teams: slug de equipo inválido (${t})`);

  for (const slug of bypassApps)
    if (!/^[a-z0-9][a-z0-9-]{0,33}$/.test(slug)) fail(`release-bypass-apps: slug de App inválido (${slug})`);
  for (const id of bypassIds) if (!/^\d{1,12}$/.test(id)) fail(`release-bypass-app-ids: App ID inválido (${id})`);
  const bypass = bypassIds.map((id) => ({ actor_id: +id, actor_type: 'Integration', bypass_mode: 'always' }));
  for (const app_slug of bypassApps) {
    const app = await orNull(gh.rest.apps.getBySlug({ app_slug }));
    if (!app) fail(`No existe la GitHub App ${app_slug} (release-bypass-apps)`);
    bypass.push({ actor_id: app.id, actor_type: 'Integration', bypass_mode: 'always' });
  }
  const appLabels = [...bypassIds.map((i) => `App ID ${i}`), ...bypassApps];
  const teamBypass: { actor_id: number; actor_type: string; bypass_mode: string }[] = [];
  const teamLabels: string[] = [];
  for (const [teams, mode, label] of [
    [teamsAlways, 'always', 'push directo'],
    [teamsPr, 'pull_request', 'solo vía PR'],
  ] as const) {
    for (const slug of teams) {
      teamBypass.push({ actor_id: await teamId(gh, org, slug), actor_type: 'Team', bypass_mode: mode });
      teamLabels.push(`${slug} (${label})`);
      const access = await orNull(
        gh.rest.teams.checkPermissionsForRepoInOrg({ org, team_slug: slug, owner: org, repo }),
      );
      if (!access)
        core.warning(`El equipo ${slug} tiene bypass pero no acceso directo a ${repo}: sin write no puede hacer merge`);
    }
  }
  const reviewerPolicies = expandReviewers(reviewerInput, (await repoOwnership(gh, org, repo)).unidad);
  const requiredReviewers = await resolveReviewers(gh, org, reviewerPolicies);
  for (const p of reviewerPolicies) {
    const access = await orNull(
      gh.rest.teams.checkPermissionsForRepoInOrg({ org, team_slug: p.team, owner: org, repo }),
    );
    if (!access)
      core.warning(`El equipo ${p.team} no tiene acceso directo a ${repo}: dale acceso (read) para que pueda aprobar`);
  }

  const branch = (await gh.rest.repos.get({ owner: org, repo })).data.default_branch;
  let codeowners: string | null = null;
  for (const path of CODEOWNERS_PATHS) {
    codeowners = await fileAt(gh, org, repo, path, branch);
    if (codeowners !== null) break;
  }
  const problems = codeownersProblems(codeowners, org, platformTeam);
  if (codeowners !== null) {
    const errors = await orNull(
      gh.request('GET /repos/{owner}/{repo}/codeowners/errors', { owner: org, repo, ref: branch }),
    );
    for (const e of errors?.errors ?? []) problems.push(`línea ${e.line}: ${e.message.split('\n')[0]}`);
  }
  if (problems.length) fail(`CODEOWNERS de ${repo} (${branch}) no válido:\n- ${problems.join('\n- ')}`);

  const review = {
    type: 'pull_request',
    parameters: {
      required_approving_review_count: approvals,
      require_code_owner_review: true,
      dismiss_stale_reviews_on_push: true,
      require_last_push_approval: true,
      required_review_thread_resolution: true,
      ...(requiredReviewers.length ? { required_reviewers: requiredReviewers } : {}),
    },
  };
  const checks = {
    type: 'required_status_checks',
    parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: check }] },
  };
  const rulesets: {
    name: string;
    target: string;
    include: string[];
    rules: object[];
    bypass: object[];
    labels: string[];
  }[] = [
    {
      name: 'platform-integration',
      target: 'branch',
      include: branching === 'tbd' ? ['~DEFAULT_BRANCH'] : ['~DEFAULT_BRANCH', 'refs/heads/develop'],
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'required_signatures' }, review, checks],
      bypass: teamBypass,
      labels: teamLabels,
    },
    {
      name: 'platform-release-branches',
      target: 'branch',
      include: ['refs/heads/release/**', 'refs/heads/hotfix/**'],
      rules: [{ type: 'non_fast_forward' }, { type: 'required_signatures' }, review, checks],
      bypass: [...bypass, ...teamBypass],
      labels: [...appLabels, ...teamLabels],
    },
    {
      name: 'platform-tags',
      target: 'tag',
      include: ['refs/tags/v*'],
      rules: [{ type: 'deletion' }, { type: 'update' }],
      bypass: [],
      labels: [],
    },
  ];
  const { data: current } = await gh.request('GET /repos/{owner}/{repo}/rulesets', { owner: org, repo, per_page: 100 });
  for (const r of rulesets) {
    const body = {
      owner: org,
      repo,
      name: r.name,
      target: r.target,
      enforcement: 'active',
      conditions: { ref_name: { include: r.include, exclude: [] } },
      rules: r.rules,
      bypass_actors: r.bypass,
    };
    const id = (current as { id: number; name: string }[]).find((x) => x.name === r.name)?.id;
    if (id) await gh.request('PUT /repos/{owner}/{repo}/rulesets/{ruleset_id}', { ...body, ruleset_id: id } as never);
    else await gh.request('POST /repos/{owner}/{repo}/rulesets', body as never);
  }
  await core.summary
    .addHeading(`Gobierno de <code>${repo}</code> (${branching})`, 3)
    .addList(
      rulesets.map(
        (r) =>
          `ruleset <code>${r.name}</code> · bypass: ${r.labels.length ? r.labels.map((a) => `<code>${a}</code>`).join(', ') : 'nadie'}`,
      ),
    )
    .write();
  if (reviewerPolicies.length)
    await core.summary
      .addRaw(`PRs: ${approvals} aprobación(es) y además, por equipo:`, true)
      .addTable([
        ['Equipo', 'Mínimo', 'Archivos'].map((data) => ({ data, header: true })),
        ...reviewerPolicies.map((p) => [
          `<code>${p.team}</code>`,
          String(p.min),
          p.patterns.map((x) => `<code>${x}</code>`).join(' '),
        ]),
      ])
      .write();

  if (branching === 'tbd') {
    await ensureLabel(
      gh,
      org,
      repo,
      'cherry-pick',
      'b85450',
      'TBD: llevar este fix a las ramas release/* activas (platform-selfservice: github-repo-cherry-pick)',
    );
    await ensureLabel(
      gh,
      org,
      repo,
      'release-only',
      'd79b00',
      'TBD: fix directo a release/* (no aplica a main). Lo pone un maintainer',
    );
    await core.summary.addRaw('- labels <code>cherry-pick</code> y <code>release-only</code>', true).write();
  }
  await applyEnvironments(gh, {
    org,
    repo,
    branching,
    environments: ['dev', 'qa', 'release-approval', 'prod'],
    releaseTeam,
    prodTeam,
    platformTeam,
  });
}

run(main);
