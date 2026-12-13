export interface Sample {
  sha: string;
  branch: string;
  at: string;
  tests: Record<string, 'p' | 'f'>;
}

export interface Flaky {
  name: string;
  sameCommit: number;
  flips: number;
  failures: number;
  runs: number;
}

export function detect(samples: Sample[], minFlips: number): Flaky[] {
  const sorted = [...samples].sort((a, b) => a.at.localeCompare(b.at));
  const names = new Set(sorted.flatMap((s) => Object.keys(s.tests)));
  const out: Flaky[] = [];
  for (const name of names) {
    const seen = sorted.filter((s) => s.tests[name]);
    const bySha = new Map<string, Set<string>>();
    const last = new Map<string, string>();
    let flips = 0;
    for (const s of seen) {
      const st = s.tests[name]!;
      bySha.set(s.sha, (bySha.get(s.sha) ?? new Set()).add(st));
      const prev = last.get(s.branch);
      if (prev && prev !== st) flips++;
      last.set(s.branch, st);
    }
    const sameCommit = [...bySha.values()].filter((v) => v.size > 1).length;
    if (sameCommit || flips >= minFlips)
      out.push({
        name,
        sameCommit,
        flips,
        failures: seen.filter((s) => s.tests[name] === 'f').length,
        runs: seen.length,
      });
  }
  return out.sort((a, b) => b.sameCommit - a.sameCommit || b.flips - a.flips);
}
