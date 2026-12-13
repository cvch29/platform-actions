import { getExecOutput } from '@actions/exec';

import { fail } from './action.js';

export async function git(
  args: string[],
  opts: { cwd?: string; allowFail?: boolean } = {},
): Promise<{ ok: boolean; out: string; err: string }> {
  const r = await getExecOutput('git', args, { cwd: opts.cwd, silent: true, ignoreReturnCode: true });
  if (r.exitCode !== 0 && !opts.allowFail) fail(`git ${args.join(' ')}: ${r.stderr.trim() || r.stdout.trim()}`);
  return { ok: r.exitCode === 0, out: r.stdout.replace(/\n$/, ''), err: r.stderr };
}

export async function out(args: string[], cwd?: string): Promise<string> {
  return (await git(args, { cwd })).out;
}

export async function revParse(ref: string, cwd?: string): Promise<string | null> {
  const r = await git(['rev-parse', '-q', '--verify', `${ref}^{commit}`], { cwd, allowFail: true });
  return r.ok ? r.out : null;
}

export async function isAncestor(a: string, b: string, cwd?: string): Promise<boolean> {
  return (await git(['merge-base', '--is-ancestor', a, b], { cwd, allowFail: true })).ok;
}

export async function requireFullHistory(cwd?: string): Promise<void> {
  if ((await out(['rev-parse', '--is-shallow-repository'], cwd)) !== 'false')
    fail('Requiere checkout con fetch-depth: 0 (historial, ramas y tags)');
}
