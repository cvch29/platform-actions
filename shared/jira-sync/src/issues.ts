export function extractKeys(text: string, projects: string[] = []): string[] {
  const keys = [...text.matchAll(/(?<![A-Za-z0-9-])([A-Z][A-Z0-9]{1,9})-([1-9]\d{0,6})(?![A-Za-z0-9])/g)].map((m) => ({
    key: `${m[1]}-${m[2]}`,
    project: m[1]!,
  }));
  const allowed = new Set(projects.map((p) => p.toUpperCase()));
  return [...new Set(keys.filter((k) => !allowed.size || allowed.has(k.project)).map((k) => k.key))];
}

export interface IssueState {
  summary?: string;
  status?: { name?: string; statusCategory?: { key?: string } };
}

export function invalidReason(state: IssueState | undefined): string | undefined {
  if (!state) return 'no existe o la cuenta de Jira no tiene acceso';
  if (state.status?.statusCategory?.key === 'done') return `está cerrado (${state.status.name ?? 'done'})`;
  return undefined;
}

export const projectOf = (key: string) => key.slice(0, key.lastIndexOf('-'));

export function commentBody(text: string, apiVersion: 2 | 3): unknown {
  if (apiVersion === 2) return { body: text };
  const paragraph = (line: string) => ({
    type: 'paragraph',
    content: line
      .split(/(https:\/\/\S+)/)
      .filter(Boolean)
      .map((part) =>
        /^https:\/\//.test(part)
          ? { type: 'text', text: part, marks: [{ type: 'link', attrs: { href: part } }] }
          : { type: 'text', text: part },
      ),
  });
  const lines = text.split('\n').filter((l) => l.trim());
  return { body: { type: 'doc', version: 1, content: lines.map(paragraph) } };
}
