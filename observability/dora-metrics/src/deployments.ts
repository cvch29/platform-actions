import { message, type GitHub } from '@platform-actions/lib/github';
import { log } from '@platform-actions/lib/log';

export const ENVS = ['dev', 'qa', 'prod'] as const;
export type Env = (typeof ENVS)[number];
export type Outcome = 'success' | 'failure' | 'pending' | 'unknown';

export interface Deployment {
  environment: Env;
  createdAt: Date;
  outcome: Outcome;
  runId: number | null;
}

export interface Tally {
  success: number;
  failure: number;
  rollbacks: number;
  pending: number;
  unknown: number;
}

const PENDING = new Set(['QUEUED', 'PENDING', 'WAITING', 'IN_PROGRESS']);

export function classify(states: string[]): Outcome {
  if (states.includes('SUCCESS')) return 'success';
  if (states.includes('FAILURE') || states.includes('ERROR')) return 'failure';
  if (states.some((s) => PENDING.has(s))) return 'pending';
  return 'unknown';
}

export function runIdOf(url: string | null | undefined): number | null {
  const m = /\/actions\/runs\/(\d+)(?:[/?#]|$)/.exec(url ?? '');
  return m ? Number(m[1]) : null;
}

export const emptyTally = (): Tally => ({ success: 0, failure: 0, rollbacks: 0, pending: 0, unknown: 0 });

export function tally(deployments: Deployment[], rollbackRuns: Set<number>): Record<Env, Tally> {
  const out = { dev: emptyTally(), qa: emptyTally(), prod: emptyTally() };
  for (const d of deployments) {
    const t = out[d.environment];
    if (d.runId !== null && rollbackRuns.has(d.runId)) t.rollbacks++;
    else t[d.outcome]++;
  }
  return out;
}

export function add(a: Tally, b: Tally): Tally {
  return {
    success: a.success + b.success,
    failure: a.failure + b.failure,
    rollbacks: a.rollbacks + b.rollbacks,
    pending: a.pending + b.pending,
    unknown: a.unknown + b.unknown,
  };
}

export const successRate = (t: Tally): number | null =>
  t.success + t.failure ? Math.round((t.success / (t.success + t.failure)) * 1000) / 10 : null;

export const isEmpty = (t: Tally): boolean => !(t.success + t.failure + t.rollbacks + t.pending + t.unknown);

const QUERY = `query($owner: String!, $repo: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    deployments(environments: ["dev", "qa", "prod"], first: 100, after: $cursor, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes { createdAt environment statuses(first: 20) { nodes { state logUrl } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

interface Page {
  repository: {
    deployments: {
      nodes: {
        createdAt: string;
        environment: string | null;
        statuses: { nodes: { state: string; logUrl: string | null }[] };
      }[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
}

export async function deploymentsOf(gh: GitHub, owner: string, repo: string, since: Date): Promise<Deployment[]> {
  const out: Deployment[] = [];
  let cursor: string | null = null;
  try {
    for (;;) {
      const page: Page = await gh.graphql<Page>(QUERY, { owner, repo, cursor });
      const d = page.repository?.deployments;
      if (!d) return out;
      for (const n of d.nodes) {
        const createdAt = new Date(n.createdAt);
        if (createdAt < since) return out;
        if (!(ENVS as readonly string[]).includes(n.environment ?? '')) continue;
        const statuses = n.statuses.nodes;
        out.push({
          environment: n.environment as Env,
          createdAt,
          outcome: classify(statuses.map((s) => s.state)),
          runId: statuses.map((s) => runIdOf(s.logUrl)).find((id) => id !== null) ?? null,
        });
      }
      if (!d.pageInfo.hasNextPage) return out;
      cursor = d.pageInfo.endCursor;
    }
  } catch (e) {
    log.warn(`${repo}: no se pudieron leer los deployments (${message(e)})`);
    return out;
  }
}
