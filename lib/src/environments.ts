import * as core from '@actions/core';

import { fail } from './action.js';
import { orNull, type GitHub } from './github.js';
import { domainOf } from './ownership.js';

export const ENVIRONMENTS = ['dev', 'qa', 'release-approval', 'security-approval', 'prod', 'prod-approval'] as const;
export type Env = (typeof ENVIRONMENTS)[number];

export const FEATURE_REFS = ['branch:feat/*', 'branch:feature/*', 'branch:fix/*'];

export function deploymentRefs(env: Env, dominio = ''): string[] {
  const feature = dominio === 'mobile' ? FEATURE_REFS : [];
  switch (env) {
    case 'dev':
      return ['branch:main', ...feature];
    case 'qa':
      return ['branch:main', 'branch:release/*', 'tag:v*', ...feature];
    case 'release-approval':
    case 'security-approval':
      return ['branch:release/*', 'tag:v*'];
    case 'prod':
    case 'prod-approval':
      return ['branch:main', 'tag:v*'];
  }
}

export async function teamId(gh: GitHub, org: string, slug: string): Promise<number> {
  const t = await orNull(gh.rest.teams.getByName({ org, team_slug: slug }));
  return t?.id ?? fail(`No existe el equipo ${slug}`);
}

interface EnvSpec {
  reviewers: string[];
  refs: string[];
}

export async function putEnvironment(gh: GitHub, org: string, repo: string, name: Env, spec: EnvSpec): Promise<void> {
  const ids = [];
  for (const t of [...new Set(spec.reviewers)]) ids.push(await teamId(gh, org, t));
  await gh.rest.repos.createOrUpdateEnvironment({
    owner: org,
    repo,
    environment_name: name,
    wait_timer: 0,
    prevent_self_review: ids.length > 0,
    reviewers: ids.map((id) => ({ type: 'Team' as const, id })),
    deployment_branch_policy: spec.refs.length ? { protected_branches: false, custom_branch_policies: true } : null,
  });
  const { data } = await gh.rest.repos.listDeploymentBranchPolicies({
    owner: org,
    repo,
    environment_name: name,
    per_page: 100,
  });
  const existing = data.branch_policies.map((p) => ({ id: p.id!, ref: `${p.type ?? 'branch'}:${p.name}` }));
  for (const ref of spec.refs) {
    if (existing.some((e) => e.ref === ref)) continue;
    const [type, pattern] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    await gh.rest.repos.createDeploymentBranchPolicy({
      owner: org,
      repo,
      environment_name: name,
      name: pattern,
      type: type as 'branch' | 'tag',
    });
  }
  for (const e of existing) {
    if (spec.refs.includes(e.ref)) continue;
    await gh.rest.repos.deleteDeploymentBranchPolicy({
      owner: org,
      repo,
      environment_name: name,
      branch_policy_id: e.id,
    });
    core.info(`Environment ${name}: ref ${e.ref} eliminada`);
  }
}

export interface ApplyEnvironments {
  org: string;
  repo: string;
  dominio?: string;
  environments: Env[];
  releaseTeam: string;
  prodTeam: string;
  platformTeam: string;
  securityTeam?: string;
}

export async function applyEnvironments(gh: GitHub, o: ApplyEnvironments): Promise<void> {
  const extra = o.platformTeam ? [o.platformTeam] : [];
  const dominio = o.dominio ?? domainOf(o.repo);
  const rows: string[][] = [];
  const wanted: string[] = [...o.environments];
  if (wanted.includes('prod')) wanted.push('prod-approval');
  if (wanted.includes('release-approval') && o.securityTeam) wanted.push('security-approval');
  for (const env of ENVIRONMENTS) {
    if (!wanted.includes(env)) continue;
    const reviewers =
      env === 'release-approval'
        ? [o.releaseTeam, ...extra]
        : env === 'prod-approval'
          ? [o.prodTeam, ...extra]
          : env === 'security-approval' && o.securityTeam
            ? [o.securityTeam]
            : [];
    const refs = deploymentRefs(env, dominio);
    await putEnvironment(gh, o.org, o.repo, env, { reviewers, refs });
    rows.push([`<code>${env}</code>`, reviewers.join(', ') || '—', refs.join(' ')]);
  }
  await core.summary
    .addHeading(`Environments de <code>${o.repo}</code>`, 3)
    .addTable([
      [
        { data: 'Environment', header: true },
        { data: 'Reviewers', header: true },
        { data: 'Deployment refs', header: true },
      ],
      ...rows,
    ])
    .write();
}

export async function addReviewer(
  gh: GitHub,
  org: string,
  repo: string,
  env: string,
  teamIdToAdd: number,
): Promise<boolean> {
  const cur = await orNull(gh.rest.repos.getEnvironment({ owner: org, repo, environment_name: env }));
  if (!cur) return false;
  const rules = cur.protection_rules ?? [];
  const rr = rules.find((r) => r.type === 'required_reviewers') as
    { prevent_self_review?: boolean; reviewers?: { type?: string; reviewer?: { id?: number } }[] } | undefined;
  const reviewers = (rr?.reviewers ?? []).map((r) => ({ type: r.type as 'User' | 'Team', id: r.reviewer!.id! }));
  if (reviewers.some((r) => r.type === 'Team' && r.id === teamIdToAdd)) return true;
  const wait = rules.find((r) => r.type === 'wait_timer') as { wait_timer?: number } | undefined;
  await gh.rest.repos.createOrUpdateEnvironment({
    owner: org,
    repo,
    environment_name: env,
    wait_timer: wait?.wait_timer ?? 0,
    prevent_self_review: rr?.prevent_self_review ?? true,
    reviewers: [...reviewers, { type: 'Team', id: teamIdToAdd }],
    deployment_branch_policy: cur.deployment_branch_policy ?? null,
  });
  return true;
}
