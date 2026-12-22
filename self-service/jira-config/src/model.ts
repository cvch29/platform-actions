export type Category = 'TODO' | 'IN_PROGRESS' | 'DONE';

export interface StatusDef {
  name: string;
  category: Category;
  description?: string;
}

export interface TransitionDef {
  name: string;
  from: string[];
  to: string;
}

export interface WorkflowDef {
  name: string;
  description?: string;
  initial: string;
  transitions: TransitionDef[];
}

export interface WorkflowSchemeDef {
  name: string;
  description?: string;
  defaultWorkflow: string;
  issueTypes: Record<string, string>;
}

export interface IssueTypeSchemeDef {
  name: string;
  description?: string;
  defaultIssueType: string;
  issueTypes: string[];
  subtaskTypes: string[];
  pinnedIds: Record<string, string>;
}

export interface Config {
  statuses: StatusDef[];
  workflows: WorkflowDef[];
  workflowScheme: WorkflowSchemeDef;
  issueTypeScheme: IssueTypeSchemeDef;
}

export interface JiraStatus {
  id: string;
  name: string;
  statusCategory: string;
  description?: string;
}

export interface JiraWorkflow {
  id: string;
  name: string;
  description?: string;
  version: { id: string; versionNumber: number };
  statuses: { statusReference: string }[];
  transitions: {
    id: string;
    name: string;
    type: 'INITIAL' | 'DIRECTED' | 'GLOBAL';
    toStatusReference: string;
    links?: { fromStatusReference: string }[];
  }[];
}

export interface WorkflowShape {
  initial?: string;
  statuses: string[];
  transitions: TransitionDef[];
}

const CATEGORIES = new Set(['TODO', 'IN_PROGRESS', 'DONE']);
const NAME = /^[\p{L}\p{N} ._·()/-]{1,60}$/u;
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what}: se esperaba un objeto`);
  return v as Record<string, unknown>;
}

function text(v: unknown, what: string, optional = false): string {
  if (v === undefined && optional) return '';
  if (typeof v !== 'string' || !NAME.test(v.trim()) || v !== v.trim())
    throw new Error(`${what}: nombre inválido (${String(v)})`);
  return v;
}

function desc(v: unknown, what: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 255)
    throw new Error(`${what}: description debe ser texto de hasta 255 caracteres`);
  return v;
}

function strings(v: unknown, what: string, wildcard = false): string[] {
  if (!Array.isArray(v) || !v.length) throw new Error(`${what}: se esperaba una lista no vacía`);
  return v.map((x, i) => (wildcard && x === '*' ? '*' : text(x, `${what}[${i}]`)));
}

function unique(names: string[], what: string): void {
  const seen: string[] = [];
  for (const n of names) {
    if (seen.some((s) => same(s, n))) throw new Error(`${what}: "${n}" repetido`);
    seen.push(n);
  }
}

export function workflowStatuses(wf: Pick<WorkflowDef, 'initial' | 'transitions'>): string[] {
  const out: string[] = [];
  for (const n of [wf.initial, ...wf.transitions.flatMap((t) => [...t.from, t.to])])
    if (n !== '*' && !out.some((o) => same(o, n))) out.push(n);
  return out;
}

export function parseConfig(raw: {
  statuses: unknown;
  workflows: unknown[];
  workflowScheme: unknown;
  issueTypeScheme: unknown;
}): Config {
  if (!Array.isArray(raw.statuses) || !raw.statuses.length)
    throw new Error('statuses.json: se esperaba una lista no vacía');
  const statuses = raw.statuses.map((s, i): StatusDef => {
    const o = obj(s, `statuses.json[${i}]`);
    const category = o.category;
    if (typeof category !== 'string' || !CATEGORIES.has(category))
      throw new Error(`statuses.json[${i}]: category debe ser TODO | IN_PROGRESS | DONE`);
    return {
      name: text(o.name, `statuses.json[${i}]`),
      category: category as Category,
      description: desc(o.description, `statuses.json[${i}]`),
    };
  });
  unique(
    statuses.map((s) => s.name),
    'statuses.json',
  );
  const known = (n: string) => n === '*' || statuses.some((s) => same(s.name, n));

  if (!raw.workflows.length) throw new Error('workflows/: falta al menos un workflow');
  const workflows = raw.workflows.map((w, i): WorkflowDef => {
    const o = obj(w, `workflows[${i}]`);
    const name = text(o.name, `workflows[${i}].name`);
    const at = `workflow "${name}"`;
    if (!Array.isArray(o.transitions) || !o.transitions.length)
      throw new Error(`${at}: transitions no puede estar vacío`);
    const transitions = o.transitions.map((t, j): TransitionDef => {
      const to = obj(t, `${at}.transitions[${j}]`);
      const tr = {
        name: text(to.name, `${at}.transitions[${j}].name`),
        from: strings(to.from, `${at}.transitions[${j}].from`, true),
        to: text(to.to, `${at}.transitions[${j}].to`),
      };
      if (tr.to === '*') throw new Error(`${at}: la transición "${tr.name}" no puede ir a *`);
      if (tr.from.includes('*') && tr.from.length > 1)
        throw new Error(`${at}: la transición "${tr.name}" usa * junto a otros estados`);
      return tr;
    });
    const wf: WorkflowDef = {
      name,
      description: desc(o.description, at),
      initial: text(o.initial, `${at}.initial`),
      transitions,
    };
    unique(
      transitions.map((t) => t.name),
      `${at}.transitions`,
    );
    for (const n of [wf.initial, ...transitions.flatMap((t) => [...t.from, t.to])])
      if (!known(n)) throw new Error(`${at}: el estado "${n}" no está en statuses.json`);
    return wf;
  });
  unique(
    workflows.map((w) => w.name),
    'workflows/',
  );

  const ws = obj(raw.workflowScheme, 'workflow-scheme.json');
  const issueTypes = obj(ws.issueTypes ?? {}, 'workflow-scheme.json issueTypes');
  const workflowScheme: WorkflowSchemeDef = {
    name: text(ws.name, 'workflow-scheme.json name'),
    description: desc(ws.description, 'workflow-scheme.json'),
    defaultWorkflow: text(ws.defaultWorkflow, 'workflow-scheme.json defaultWorkflow'),
    issueTypes: Object.fromEntries(
      Object.entries(issueTypes).map(([k, v]) => [
        text(k, 'workflow-scheme.json issueTypes'),
        text(v, `issueTypes.${k}`),
      ]),
    ),
  };
  for (const w of [workflowScheme.defaultWorkflow, ...Object.values(workflowScheme.issueTypes)])
    if (!workflows.some((x) => same(x.name, w)))
      throw new Error(`workflow-scheme.json: el workflow "${w}" no está en workflows/`);

  const its = obj(raw.issueTypeScheme, 'issuetype-scheme.json');
  if (!Array.isArray(its.issueTypes) || !its.issueTypes.length)
    throw new Error('issuetype-scheme.json issueTypes: se esperaba una lista no vacía');
  const types = its.issueTypes.map((t, i) => {
    const what = `issuetype-scheme.json issueTypes[${i}]`;
    if (typeof t === 'string') return { name: text(t, what), subtask: false, id: undefined };
    const o = obj(t, what);
    if (o.subtask !== undefined && typeof o.subtask !== 'boolean')
      throw new Error(`${what}: subtask debe ser true | false`);
    if (o.id !== undefined && (typeof o.id !== 'string' || !/^\d{1,12}$/.test(o.id)))
      throw new Error(`${what}: id debe ser el id numérico del tipo en Jira, como texto`);
    return { name: text(o.name, what), subtask: o.subtask === true, id: o.id as string | undefined };
  });
  const issueTypeScheme: IssueTypeSchemeDef = {
    name: text(its.name, 'issuetype-scheme.json name'),
    description: desc(its.description, 'issuetype-scheme.json'),
    defaultIssueType: text(its.defaultIssueType, 'issuetype-scheme.json defaultIssueType'),
    issueTypes: types.map((t) => t.name),
    subtaskTypes: types.filter((t) => t.subtask).map((t) => t.name),
    pinnedIds: Object.fromEntries(types.filter((t) => t.id).map((t) => [t.name, t.id!])),
  };
  if (issueTypeScheme.subtaskTypes.some((t) => same(t, issueTypeScheme.defaultIssueType)))
    throw new Error('issuetype-scheme.json: el tipo por defecto no puede ser de subtarea');
  unique(issueTypeScheme.issueTypes, 'issuetype-scheme.json issueTypes');
  for (const t of [issueTypeScheme.defaultIssueType, ...Object.keys(workflowScheme.issueTypes)])
    if (!issueTypeScheme.issueTypes.some((x) => same(x, t)))
      throw new Error(`El tipo de issue "${t}" no está en issuetype-scheme.json issueTypes`);

  return { statuses, workflows, workflowScheme, issueTypeScheme };
}

const CATEGORY_KEYS: Record<string, Category> = { new: 'TODO', indeterminate: 'IN_PROGRESS', done: 'DONE' };

export const categoryOf = (c: string) => CATEGORY_KEYS[c.toLowerCase()] ?? c.toUpperCase();

export function diffStatuses(
  desired: StatusDef[],
  existing: JiraStatus[],
): { create: StatusDef[]; update: (StatusDef & { id: string })[]; unchanged: number } {
  const create: StatusDef[] = [];
  const update: (StatusDef & { id: string })[] = [];
  let unchanged = 0;
  for (const d of desired) {
    const e = existing.find((x) => same(x.name, d.name));
    if (!e) create.push(d);
    else if (
      categoryOf(e.statusCategory) !== d.category ||
      (d.description !== undefined && e.description !== undefined && e.description !== d.description)
    )
      update.push({ ...d, id: e.id });
    else unchanged++;
  }
  return { create, update, unchanged };
}

export function shapeOf(wf: JiraWorkflow, statusName: (ref: string) => string): WorkflowShape {
  const shape: WorkflowShape = { statuses: wf.statuses.map((s) => statusName(s.statusReference)), transitions: [] };
  for (const t of wf.transitions) {
    const to = statusName(t.toStatusReference);
    if (t.type === 'INITIAL') shape.initial = to;
    else
      shape.transitions.push({
        name: t.name,
        from: t.type === 'GLOBAL' ? ['*'] : (t.links ?? []).map((l) => statusName(l.fromStatusReference)),
        to,
      });
  }
  return shape;
}

const setKey = (xs: string[]) =>
  [...xs]
    .map((x) => x.toLocaleLowerCase())
    .sort()
    .join('|');

export function diffWorkflow(desired: WorkflowDef, current: WorkflowShape | undefined): string[] {
  if (!current)
    return [`nuevo: ${workflowStatuses(desired).length} estados, ${desired.transitions.length} transiciones`];
  const changes: string[] = [];
  const want = workflowStatuses(desired);
  for (const s of want) if (!current.statuses.some((c) => same(c, s))) changes.push(`+ estado ${s}`);
  for (const s of current.statuses) if (!want.some((w) => same(w, s))) changes.push(`- estado ${s}`);
  if (!current.initial || !same(current.initial, desired.initial))
    changes.push(`inicial ${current.initial ?? '—'} → ${desired.initial}`);
  for (const t of desired.transitions) {
    const c = current.transitions.find((x) => same(x.name, t.name));
    if (!c) changes.push(`+ transición ${t.name} (${t.from.join(', ')} → ${t.to})`);
    else if (setKey(c.from) !== setKey(t.from) || !same(c.to, t.to))
      changes.push(`~ transición ${t.name}: ${c.from.join(', ')} → ${c.to} ⇒ ${t.from.join(', ')} → ${t.to}`);
  }
  for (const c of current.transitions)
    if (!desired.transitions.some((t) => same(t.name, c.name))) changes.push(`- transición ${c.name}`);
  return changes;
}

export function buildWorkflow(
  wf: WorkflowDef,
  ref: (status: string) => string,
  existingIds: Map<string, string> = new Map(),
): Record<string, unknown> {
  const used = [...existingIds.values()].map(Number).filter(Number.isFinite);
  let next = Math.max(1, ...used);
  const idFor = (name: string) => {
    const found = [...existingIds].find(([k]) => same(k, name));
    if (found) return found[1];
    next += 10;
    return String(next);
  };
  const base = { description: '', properties: {}, actions: [], validators: [], triggers: [] };
  return {
    name: wf.name,
    description: wf.description ?? '',
    statuses: workflowStatuses(wf).map((s) => ({ statusReference: ref(s), properties: {} })),
    transitions: [
      {
        ...base,
        id: existingIds.get('__initial__') ?? '1',
        name: 'Crear',
        type: 'INITIAL',
        toStatusReference: ref(wf.initial),
        links: [],
      },
      ...wf.transitions.map((t) => ({
        ...base,
        id: idFor(t.name),
        name: t.name,
        type: t.from.includes('*') ? 'GLOBAL' : 'DIRECTED',
        toStatusReference: ref(t.to),
        links: t.from.includes('*') ? [] : t.from.map((f) => ({ fromStatusReference: ref(f) })),
      })),
    ],
  };
}

export function diffMap(want: Record<string, string>, have: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(want)) if (have[k] !== v) out.push(`${k}: ${have[k] ?? '—'} → ${v}`);
  for (const k of Object.keys(have)) if (!(k in want)) out.push(`${k}: ${have[k]} → (por defecto)`);
  return out;
}

const VOLATILE = new Set(['created', 'updated', 'lastModified', 'createdAt', 'updatedAt', 'authorAccountId', 'actor']);

export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => !VOLATILE.has(k))
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

export function ruleUuid(rule: unknown): string | undefined {
  const o = rule as { uuid?: unknown; rule?: { uuid?: unknown } } | null;
  const u = o?.rule?.uuid ?? o?.uuid;
  return typeof u === 'string' && /^[0-9a-f-]{36}$/i.test(u) ? u : undefined;
}

export function ruleName(rule: unknown): string {
  const o = rule as { name?: unknown; rule?: { name?: unknown } } | null;
  const n = o?.rule?.name ?? o?.name;
  return typeof n === 'string' ? n : '(sin nombre)';
}
