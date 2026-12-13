import { bump, highest } from '@platform-actions/lib/semver';

export function actionsOf(files: string[]): string[] {
  const dirs = files.map((f) => /^(.+)\/dist\//.exec(f)?.[1]).filter((d): d is string => !!d);
  return [...new Set(dirs)].sort();
}

export function nextVersion(
  tags: string[],
  messages: string,
  initial: string,
): { previous: string | null; next: string } {
  const previous = highest(tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t)));
  return { previous, next: previous ? bump(previous, messages) : initial };
}

export function relevantSubjects(messages: string[]): string[] {
  return messages.map((m) => m.split('\n')[0] ?? '').filter((s) => s && !s.startsWith('build(dist):'));
}

export function releaseNotes(o: {
  actions: string[];
  subjects: string[];
  previous: string | null;
  compareUrl?: string;
}): string {
  const out: string[] = [];
  if (o.actions.length) out.push('### Actions JavaScript recompiladas', '', ...o.actions.map((a) => `- \`${a}\``), '');
  if (o.subjects.length)
    out.push(`### Cambios${o.previous ? ` desde ${o.previous}` : ''}`, '', ...o.subjects.map((s) => `- ${s}`), '');
  if (o.compareUrl) out.push(`**Diff**: ${o.compareUrl}`);
  return out.join('\n').trim() || 'Sin cambios de código desde la versión anterior.';
}
