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
  issuetype?: { name?: string; subtask?: boolean; hierarchyLevel?: number };
  parent?: { key?: string };
}

export const isSubtask = (state: IssueState | undefined) =>
  state?.issuetype?.subtask === true || state?.issuetype?.hierarchyLevel === -1;

export const targetOf = (key: string, state: IssueState | undefined) =>
  isSubtask(state) && state?.parent?.key ? state.parent.key : key;

export function invalidReason(state: IssueState | undefined): string | undefined {
  if (!state) return 'no existe o la cuenta de Jira no tiene acceso';
  const type = state.issuetype;
  if (!isSubtask(state) && ((type?.hierarchyLevel ?? 0) >= 1 || /^(epic|épica)$/i.test(type?.name ?? '')))
    return `es una ${type?.name ?? 'épica'}: usa la clave de una historia, tarea, bug o subtarea`;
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
