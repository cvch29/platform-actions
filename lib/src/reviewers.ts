import { fail } from './action.js';
import { orNull, type GitHub } from './github.js';
import { RX } from './inputs.js';

export interface ReviewerPolicy {
  team: string;
  min: number;
  patterns: string[];
}

export interface RequiredReviewer {
  file_patterns: string[];
  minimum_approvals: number;
  reviewer: { id: number; type: 'Team' };
}

const PATTERN = /^!?[A-Za-z0-9._*?/[\]{}-]{1,200}$/;
const TEAM = /^(\{vertical\}-)?[a-z0-9][a-z0-9-]*$/;

export function parseReviewers(value: string, source = 'required-reviewers'): ReviewerPolicy[] {
  const policies: ReviewerPolicy[] = [];
  for (const entry of value
    .split(/[;\n]+/)
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [team = '', min = '', patterns = '', ...rest] = entry.split(':').map((p) => p.trim());
    if (rest.length || !TEAM.test(team) || !/^(10|\d)$/.test(min))
      fail(
        `${source}: entrada inválida "${entry}" (formato equipo:mínimo:patrón,patrón; mínimo 0-10; el único marcador es {vertical})`,
      );
    const files = [
      ...new Set(
        patterns
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean),
      ),
    ];
    if (!files.length || files.length > 15 || files.some((p) => !PATTERN.test(p)))
      fail(`${source}: patrones inválidos en "${entry}" (1-15 patrones fnmatch, ! para excluir)`);
    if (policies.some((p) => p.team === team)) fail(`${source}: el equipo ${team} aparece más de una vez`);
    policies.push({ team, min: +min, patterns: files });
  }
  return policies;
}

export function expandReviewers(policies: ReviewerPolicy[], vertical: string): ReviewerPolicy[] {
  const out = policies.map((p) => {
    if (!p.team.startsWith('{vertical}-')) return p;
    if (!RX.kebab.test(vertical))
      fail('required-reviewers usa {vertical} pero el repo no declara una custom property cp_vertical válida');
    return { ...p, team: p.team.replace('{vertical}', vertical) };
  });
  if (new Set(out.map((p) => p.team)).size !== out.length)
    fail('required-reviewers: equipos repetidos tras resolver {vertical}');
  return out;
}

export function formatReviewers(policies: ReviewerPolicy[]): string {
  return policies.map((p) => `${p.team}:${p.min}:${p.patterns.join(',')}`).join(';');
}

export async function resolveReviewers(
  gh: GitHub,
  org: string,
  policies: ReviewerPolicy[],
): Promise<RequiredReviewer[]> {
  const out: RequiredReviewer[] = [];
  for (const p of policies) {
    const team = await orNull(gh.rest.teams.getByName({ org, team_slug: p.team }));
    if (!team) fail(`No existe el equipo ${p.team} (required-reviewers)`);
    out.push({ file_patterns: p.patterns, minimum_approvals: p.min, reviewer: { id: team.id, type: 'Team' } });
  }
  return out;
}
