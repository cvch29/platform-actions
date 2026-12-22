import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { applyEnvironments } from '@platform-actions/lib/environments';
import { client, orNull } from '@platform-actions/lib/github';
import { choice, int, list, RX, str } from '@platform-actions/lib/inputs';
import { repoOwnership } from '@platform-actions/lib/ownership';
import { ensureLabel } from '@platform-actions/lib/pulls';
import { expandReviewers, parseReviewers, resolveReviewers } from '@platform-actions/lib/reviewers';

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
  const reviewerInput = parseReviewers(str('required-reviewers'));
  const gh = client(str('token', { required: true }));

  for (const slug of bypassApps)
    if (!/^[a-z0-9][a-z0-9-]{0,33}$/.test(slug)) fail(`release-bypass-apps: slug de App inválido (${slug})`);
  for (const id of bypassIds) if (!/^\d{1,12}$/.test(id)) fail(`release-bypass-app-ids: App ID inválido (${id})`);
  const bypass = bypassIds.map((id) => ({ actor_id: +id, actor_type: 'Integration', bypass_mode: 'always' }));
  for (const app_slug of bypassApps) {
    const app = await orNull(gh.rest.apps.getBySlug({ app_slug }));
    if (!app) fail(`No existe la GitHub App ${app_slug} (release-bypass-apps)`);
    bypass.push({ actor_id: app.id, actor_type: 'Integration', bypass_mode: 'always' });
  }
  const reviewerPolicies = expandReviewers(reviewerInput, (await repoOwnership(gh, org, repo)).tribu);
  const requiredReviewers = await resolveReviewers(gh, org, reviewerPolicies);
  for (const p of reviewerPolicies) {
    const access = await orNull(
      gh.rest.teams.checkPermissionsForRepoInOrg({ org, team_slug: p.team, owner: org, repo }),
    );
    if (!access)
      core.warning(`El equipo ${p.team} no tiene acceso directo a ${repo}: dale acceso (read) para que pueda aprobar`);
  }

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
  const rulesets: { name: string; target: string; include: string[]; rules: object[]; bypass?: object[] }[] = [
    {
      name: 'platform-integration',
      target: 'branch',
      include: branching === 'tbd' ? ['~DEFAULT_BRANCH'] : ['~DEFAULT_BRANCH', 'refs/heads/develop'],
      rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'required_signatures' }, review, checks],
    },
    {
      name: 'platform-release-branches',
      target: 'branch',
      include: ['refs/heads/release/**', 'refs/heads/hotfix/**'],
      rules: [{ type: 'non_fast_forward' }, { type: 'required_signatures' }, review, checks],
      bypass,
    },
    {
      name: 'platform-tags',
      target: 'tag',
      include: ['refs/tags/v*'],
      rules: [{ type: 'deletion' }, { type: 'update' }],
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
      ...(r.bypass?.length ? { bypass_actors: r.bypass } : {}),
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
          `ruleset <code>${r.name}</code>${r.bypass?.length ? ` · bypass: ${[...bypassIds.map((i) => `App ID ${i}`), ...bypassApps].map((a) => `<code>${a}</code>`).join(', ')}` : ''}`,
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
