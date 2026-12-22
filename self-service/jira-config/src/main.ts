import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { baseUrl, HttpError, request, type RequestOptions } from '@platform-actions/lib/http';
import { str } from '@platform-actions/lib/inputs';

import {
  buildWorkflow,
  diffMap,
  diffStatuses,
  diffWorkflow,
  parseConfig,
  ruleName,
  ruleUuid,
  shapeOf,
  stableJson,
  type Config,
  type JiraStatus,
  type JiraWorkflow,
  type WorkflowDef,
} from './model.js';

type Mode = 'plan' | 'apply' | 'create-project';

interface Ctx {
  site: string;
  headers: Record<string, string>;
  apply: boolean;
  rows: string[][];
  changes: number;
  skipped: Set<string>;
}

const api = <T>(c: Ctx, path: string, o: RequestOptions = {}) =>
  request<T>(`${c.site}/rest/api/3${path}`, { ...o, headers: { ...c.headers, ...o.headers } });

const errMsg = (e: unknown) =>
  e instanceof HttpError ? `HTTP ${e.status}: ${e.body.slice(0, 400)}` : e instanceof Error ? e.message : String(e);

function row(c: Ctx, what: string, result: string, changed = false): void {
  c.rows.push([what, result]);
  if (changed) c.changes++;
}

async function paged<T>(c: Ctx, path: string): Promise<T[]> {
  const out: T[] = [];
  for (let startAt = 0; ;) {
    const sep = path.includes('?') ? '&' : '?';
    const page = await api<{ values?: T[]; isLast?: boolean; total?: number }>(
      c,
      `${path}${sep}startAt=${startAt}&maxResults=50`,
    );
    const values = page?.values ?? [];
    out.push(...values);
    startAt += values.length;
    if (!values.length || page?.isLast === true || (page?.total !== undefined && startAt >= page.total)) return out;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`${path}: JSON inválido (${e instanceof Error ? e.message : String(e)})`);
  }
}

const jsonFiles = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => join(dir, f))
    : [];

function loadConfig(dir: string): { config: Config; rules: { file: string; rule: unknown }[] } {
  for (const f of ['statuses.json', 'workflow-scheme.json', 'issuetype-scheme.json'])
    if (!existsSync(join(dir, f))) fail(`Falta ${join(dir, f)}`);
  try {
    const config = parseConfig({
      statuses: readJson(join(dir, 'statuses.json')),
      workflows: jsonFiles(join(dir, 'workflows')).map(readJson),
      workflowScheme: readJson(join(dir, 'workflow-scheme.json')),
      issueTypeScheme: readJson(join(dir, 'issuetype-scheme.json')),
    });
    const rules = jsonFiles(join(dir, 'automation')).map((file) => ({ file, rule: readJson(file) }));
    return { config, rules };
  } catch (e) {
    fail(`Configuración de Jira inválida: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const globalStatuses = async (c: Ctx) =>
  (await paged<JiraStatus & { scope?: { type?: string } }>(c, '/statuses/search')).filter(
    (s) => (s.scope?.type ?? 'GLOBAL') === 'GLOBAL',
  );

async function syncStatuses(c: Ctx, config: Config): Promise<JiraStatus[]> {
  const existing = await globalStatuses(c);
  const d = diffStatuses(config.statuses, existing);
  for (const s of d.create) row(c, `Estado ${s.name}`, `${c.apply ? 'creado' : 'se crea'} (${s.category})`, true);
  for (const s of d.update)
    row(c, `Estado ${s.name}`, `${c.apply ? 'actualizado' : 'se actualiza'} (${s.category})`, true);
  if (d.unchanged) row(c, 'Estados', `${d.unchanged} sin cambios`);
  if (!c.apply) return existing;
  const body = (s: (typeof config.statuses)[number]) => ({
    name: s.name,
    statusCategory: s.category,
    description: s.description ?? '',
  });
  if (d.create.length)
    await api(c, '/statuses', { method: 'POST', body: { scope: { type: 'GLOBAL' }, statuses: d.create.map(body) } });
  if (d.update.length)
    await api(c, '/statuses', { method: 'PUT', body: { statuses: d.update.map((s) => ({ id: s.id, ...body(s) })) } });
  return d.create.length || d.update.length ? globalStatuses(c) : existing;
}

async function readWorkflow(
  c: Ctx,
  name: string,
): Promise<{ wf: JiraWorkflow; statuses: (JiraStatus & { statusReference: string })[] } | undefined> {
  const res = await api<{ workflows?: JiraWorkflow[]; statuses?: (JiraStatus & { statusReference: string })[] }>(
    c,
    '/workflows',
    { method: 'POST', body: { workflowNames: [name] }, retry: true },
  ).catch((e: unknown) => {
    if (e instanceof HttpError && (e.status === 404 || e.status === 400)) return undefined;
    throw e;
  });
  const wf = res?.workflows?.find((w) => w.name === name);
  return wf ? { wf, statuses: res?.statuses ?? [] } : undefined;
}

async function validated(c: Ctx, path: string, payload: unknown, what: string): Promise<void> {
  const res = await api<{ errors?: { code?: string; message?: string }[] }>(c, `${path}/validation`, {
    method: 'POST',
    body: { payload, validationOptions: { levels: ['ERROR'] } },
  });
  const errors = res?.errors ?? [];
  if (errors.length) fail(`${what}: Jira rechazó el workflow: ${errors.map((e) => e.message ?? e.code).join('; ')}`);
}

async function syncWorkflow(c: Ctx, wf: WorkflowDef, statuses: JiraStatus[]): Promise<void> {
  const current = await readWorkflow(c, wf.name);
  const refName = new Map((current?.statuses ?? []).map((s) => [s.statusReference, s.name]));
  const changes = diffWorkflow(wf, current && shapeOf(current.wf, (r) => refName.get(r) ?? r));
  if (current && !changes.length) return row(c, `Workflow ${wf.name}`, 'sin cambios');
  row(c, `Workflow ${wf.name}`, `${c.apply ? 'aplicado' : 'cambios'}: ${changes.join(' · ')}`, true);
  if (!c.apply) return;

  const refs = new Map((current?.statuses ?? []).map((s) => [s.name.toLocaleLowerCase(), s.statusReference]));
  const ref = (name: string) => {
    const k = name.toLocaleLowerCase();
    if (!refs.has(k)) refs.set(k, randomUUID());
    return refs.get(k)!;
  };
  const ids = new Map(
    (current?.wf.transitions ?? []).map((t) => [t.type === 'INITIAL' ? '__initial__' : t.name, t.id]),
  );
  const body = buildWorkflow(wf, ref, ids);
  const used = (body.statuses as { statusReference: string }[]).map((s) => s.statusReference);
  const statusList = [...refs]
    .filter(([, r]) => used.includes(r))
    .map(([k, r]) => {
      const s = statuses.find((x) => x.name.toLocaleLowerCase() === k);
      if (!s) fail(`El estado "${k}" no existe en Jira: corre primero apply para crear los estados`);
      return { id: s.id, name: s.name, statusCategory: s.statusCategory, statusReference: r };
    });

  if (!current) {
    const payload = { scope: { type: 'GLOBAL' }, statuses: statusList, workflows: [body] };
    await validated(c, '/workflows/create', payload, wf.name);
    await api(c, '/workflows/create', { method: 'POST', body: payload });
  } else {
    const payload = {
      statuses: statusList,
      workflows: [{ ...body, id: current.wf.id, version: current.wf.version }],
    };
    await validated(c, '/workflows/update', payload, wf.name);
    await api(c, '/workflows/update', { method: 'POST', body: payload });
  }
}

type TypeIds = Map<string, string | undefined>;

interface IssueType {
  id: string;
  name: string;
  scope?: unknown;
}

async function findHiddenType(c: Ctx, name: string, known: IssueType[]): Promise<IssueType | undefined> {
  const seen = new Set(known.map((k) => k.id));
  const ids = [
    ...new Set((await paged<{ issueTypeId: string }>(c, '/issuetypescheme/mapping')).map((m) => m.issueTypeId)),
  ];
  for (const id of ids.filter((x) => !seen.has(x))) {
    const t = await api<IssueType>(c, `/issuetype/${id}`).catch(() => undefined);
    if (t && !t.scope && t.name.toLocaleLowerCase() === name.toLocaleLowerCase()) {
      core.info(`Tipo "${name}" encontrado por id (${t.id}); la lista de tipos de Jira todavía no lo incluye`);
      return t;
    }
  }
  return undefined;
}

async function syncIssueTypes(c: Ctx, config: Config): Promise<TypeIds> {
  const s = config.issueTypeScheme;
  let types = await api<IssueType[]>(c, '/issuetype');
  const find = (n: string, scoped = false) =>
    types.find((x) => Boolean(x.scope) === scoped && x.name.toLocaleLowerCase() === n.toLocaleLowerCase());
  const listed = () => types.map((x) => `${x.name} (${x.id}${x.scope ? ', de proyecto' : ''})`).join(', ');
  const resolved = new Map<string, string>();

  for (const [n, id] of Object.entries(s.pinnedIds)) {
    const t = await api<IssueType>(c, `/issuetype/${id}`).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 404)
        fail(`issuetype-scheme.json: el id ${id} de "${n}" no existe en Jira`);
      throw e;
    });
    if (t.scope) fail(`issuetype-scheme.json: el id ${id} de "${n}" es un tipo de proyecto (team-managed), no global`);
    resolved.set(n, id);
    if (t.name.toLocaleLowerCase() !== n.toLocaleLowerCase())
      core.info(`"${n}" fijado por id ${id}; Jira lo muestra como "${t.name}"`);
  }

  const missing = s.issueTypes.filter((n) => !resolved.has(n) && !find(n));
  for (const n of missing) {
    if (/^(epic|épica)$/i.test(n))
      fail(
        `El tipo "${n}" no existe como tipo global y las épicas no se crean por API. Usa el nombre o el id que tiene tu sitio (tipos: ${listed()})`,
      );
    const sub = s.subtaskTypes.includes(n);
    const hint = find(n, true) ? ' · existe solo en un proyecto team-managed' : '';
    if (!c.apply) {
      row(c, `Tipo de issue ${n}`, `se crea (${sub ? 'subtarea' : 'estándar'})${hint}`, true);
      continue;
    }
    const outcome = await api<{ id?: string }>(c, '/issuetype', {
      method: 'POST',
      body: { name: n, description: '', hierarchyLevel: sub ? -1 : 0 },
    }).then(
      (r) => ({ id: r?.id, how: 'creado' }),
      async (e: unknown) => {
        if (!(e instanceof HttpError && e.status === 409)) throw e;
        types = await api(c, '/issuetype');
        const existing = find(n) ?? (await findHiddenType(c, n, types));
        return { id: existing?.id, how: 'ya existía: se usa' };
      },
    );
    if (outcome.id) {
      resolved.set(n, outcome.id);
      row(
        c,
        `Tipo de issue ${n}`,
        `${outcome.how} (${sub ? 'subtarea' : 'estándar'})${hint}`,
        outcome.how === 'creado',
      );
      continue;
    }
    if (n === s.defaultIssueType)
      fail(
        `Jira dice que ya existe el tipo "${n}" (tipo por defecto del esquema) pero no lo devuelve. Fija su id en issuetype-scheme.json: { "name": "${n}", "id": "<id>" }. Tipos que devuelve Jira: ${listed()}`,
      );
    c.skipped.add(n);
    const msg = `Jira dice que ya existe un tipo "${n}" pero no lo devuelve${sub ? ' (¿subtareas desactivadas?)' : ''}: se deja fuera de los esquemas. Para incluirlo, fija su id en issuetype-scheme.json: { "name": "${n}", "id": "<id>" } (⚙ Configuración → Incidencias → Tipos de incidencia → Editar: el id está en la URL). Tipos que devuelve Jira: ${listed()}`;
    core.warning(msg);
    row(
      c,
      `Tipo de issue ${n}`,
      '⚠️ no se pudo resolver: se deja fuera de los esquemas (fija su id en issuetype-scheme.json)',
    );
  }
  if (!missing.length) row(c, 'Tipos de issue', `${s.issueTypes.length} sin cambios`);
  return new Map(s.issueTypes.map((n) => [n, resolved.get(n) ?? find(n)?.id]));
}

function pending(c: Ctx, ids: TypeIds, names: string[], what: string): string[] {
  const waiting = names.filter((n) => !c.skipped.has(n) && !ids.get(n));
  if (waiting.length && c.apply)
    fail(
      `${what}: no se pudo obtener el id de los tipos ${waiting.join(', ')} recién creados; vuelve a correr apply en unos minutos`,
    );
  return waiting;
}

async function findByName<T extends { id: string | number; name: string }>(c: Ctx, path: string, name: string) {
  return (await paged<T>(c, path)).find((s) => s.name === name);
}

async function syncIssueTypeScheme(c: Ctx, config: Config, typeIds: TypeIds): Promise<void> {
  const s = config.issueTypeScheme;
  const waiting = pending(c, typeIds, s.issueTypes, `Esquema de tipos ${s.name}`);
  if (waiting.length)
    return row(c, `Esquema de tipos ${s.name}`, `se crea o completa después de crear: ${waiting.join(', ')}`, true);
  const ids = new Map(s.issueTypes.filter((n) => !c.skipped.has(n)).map((n) => [n, typeIds.get(n)!]));
  const want = [...ids.values()];
  const def = ids.get(s.defaultIssueType)!;
  const current = await findByName<{ id: string; name: string; defaultIssueTypeId?: string }>(
    c,
    '/issuetypescheme',
    s.name,
  );
  if (!current) {
    row(
      c,
      `Esquema de tipos ${s.name}`,
      `${c.apply ? 'creado' : 'se crea'}: ${[...ids.keys()].join(', ')}${c.skipped.size ? ` (sin ${[...c.skipped].join(', ')})` : ''}`,
      true,
    );
    if (c.apply)
      await api(c, '/issuetypescheme', {
        method: 'POST',
        body: { name: s.name, description: s.description ?? '', defaultIssueTypeId: def, issueTypeIds: want },
      });
    return;
  }
  const have = (
    await paged<{ issueTypeId: string }>(c, `/issuetypescheme/mapping?issueTypeSchemeId=${current.id}`)
  ).map((m) => m.issueTypeId);
  const missing = want.filter((id) => !have.includes(id));
  const changes = [
    ...[...ids].filter(([, id]) => missing.includes(id)).map(([n]) => `+ ${n}`),
    ...(current.defaultIssueTypeId !== def ? [`por defecto → ${s.defaultIssueType}`] : []),
  ];
  if (!changes.length) return row(c, `Esquema de tipos ${s.name}`, 'sin cambios');
  row(c, `Esquema de tipos ${s.name}`, `${c.apply ? 'aplicado' : 'cambios'}: ${changes.join(' · ')}`, true);
  if (!c.apply) return;
  if (missing.length)
    await api(c, `/issuetypescheme/${current.id}/issuetype`, { method: 'PUT', body: { issueTypeIds: missing } });
  if (current.defaultIssueTypeId !== def)
    await api(c, `/issuetypescheme/${current.id}`, { method: 'PUT', body: { defaultIssueTypeId: def } });
}

async function syncWorkflowScheme(c: Ctx, config: Config, typeIds: TypeIds): Promise<void> {
  const s = config.workflowScheme;
  const waiting = pending(c, typeIds, Object.keys(s.issueTypes), `Esquema de workflows ${s.name}`);
  if (waiting.length)
    return row(c, `Esquema de workflows ${s.name}`, `se crea o completa después de crear: ${waiting.join(', ')}`, true);
  const ids = new Map(
    Object.keys(s.issueTypes)
      .filter((n) => !c.skipped.has(n))
      .map((n) => [n, typeIds.get(n)!]),
  );
  const mappings = Object.fromEntries([...ids].map(([n, id]) => [id, s.issueTypes[n]!]));
  const names = Object.fromEntries([...ids].map(([n, id]) => [id, n]));
  const current = await findByName<{
    id: number;
    name: string;
    defaultWorkflow?: string;
    issueTypeMappings?: Record<string, string>;
  }>(c, '/workflowscheme', s.name);
  const body = {
    name: s.name,
    description: s.description ?? '',
    defaultWorkflow: s.defaultWorkflow,
    issueTypeMappings: mappings,
  };
  if (!current) {
    row(
      c,
      `Esquema de workflows ${s.name}`,
      `${c.apply ? 'creado' : 'se crea'}: por defecto ${s.defaultWorkflow}`,
      true,
    );
    if (c.apply) await api(c, '/workflowscheme', { method: 'POST', body });
    return;
  }
  const changes = [
    ...(current.defaultWorkflow !== s.defaultWorkflow ? [`por defecto → ${s.defaultWorkflow}`] : []),
    ...diffMap(mappings, current.issueTypeMappings ?? {}).map((d) => d.replace(/^(\d+)/, (id) => names[id] ?? id)),
  ];
  if (!changes.length) return row(c, `Esquema de workflows ${s.name}`, 'sin cambios');
  row(c, `Esquema de workflows ${s.name}`, `${c.apply ? 'aplicado' : 'cambios'}: ${changes.join(' · ')}`, true);
  if (!c.apply) return;
  const res = await api<{ id?: number; draft?: boolean }>(c, `/workflowscheme/${current.id}`, {
    method: 'PUT',
    body: { ...body, updateDraftIfNeeded: true },
  });
  if (res?.draft) {
    await api(c, `/workflowscheme/${current.id}/draft/publish`, { method: 'POST', body: { statusMappings: [] } });
    core.info(`Borrador del esquema ${s.name} publicado (la migración de issues corre en segundo plano en Jira)`);
  }
}

async function syncAutomation(c: Ctx, rules: { file: string; rule: unknown }[]): Promise<void> {
  if (!rules.length) return row(c, 'Automation', 'sin reglas en automation/');
  const tenant = await request<{ cloudId?: string }>(`${c.site}/_edge/tenant_info`);
  if (!tenant?.cloudId) fail('No se pudo obtener el cloudId del sitio (solo Jira Cloud)');
  const base = `${c.site}/gateway/api/automation/public/jira/${tenant.cloudId}/rest/v1/rule`;
  const call = <T>(path: string, o: RequestOptions = {}) =>
    request<T>(`${base}${path}`, { ...o, headers: { ...c.headers, ...o.headers } });
  for (const { file, rule } of rules) {
    const uuid = ruleUuid(rule);
    const what = `Regla ${ruleName(rule)} (${file.split('/').pop()})`;
    if (!uuid) {
      row(c, what, c.apply ? 'creada: exportarla de nuevo para guardar su uuid' : 'se crea (sin uuid)', true);
      if (c.apply) await call('', { method: 'POST', body: rule });
      continue;
    }
    const current = await call<unknown>(`/${uuid}`).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 404) return undefined;
      throw e;
    });
    if (current === undefined) fail(`${what}: no existe la regla ${uuid} en este sitio (quitar el uuid para crearla)`);
    if (stableJson(current) === stableJson(rule)) {
      row(c, what, 'sin cambios');
      continue;
    }
    row(c, what, c.apply ? 'actualizada' : 'cambia', true);
    if (c.apply) await call(`/${uuid}`, { method: 'PUT', body: rule });
  }
}

async function resolveLead(c: Ctx, value: string): Promise<string> {
  if (!value) return (await api<{ accountId: string }>(c, '/myself')).accountId;
  if (!value.includes('@')) return value;
  const users = await api<{ accountId: string; accountType?: string; active?: boolean; emailAddress?: string }[]>(
    c,
    `/user/search?query=${encodeURIComponent(value)}`,
  );
  const humans = users.filter((u) => u.accountType === 'atlassian' && u.active !== false);
  const exact = humans.filter((u) => u.emailAddress?.toLowerCase() === value.toLowerCase());
  const match = exact.length === 1 ? exact : humans;
  if (match.length !== 1)
    fail(
      `project-lead: ${match.length ? 'varias cuentas coinciden' : 'ninguna cuenta activa coincide'} con el correo indicado; usa el accountId (Perfil en Jira: última parte de la URL)`,
    );
  return match[0]!.accountId;
}

async function createProject(c: Ctx, config: Config): Promise<void> {
  const key = str('project-key', {
    required: true,
    pattern: /^[A-Z][A-Z0-9]{1,9}$/,
    message: 'project-key: 2-10 mayúsculas o dígitos, empieza con letra',
  });
  const name = str('project-name', {
    required: true,
    pattern: /^[\p{L}\p{N} ._-]{2,80}$/u,
    message: 'project-name inválido',
  });
  const lead = await resolveLead(
    c,
    str('project-lead', {
      pattern: /^([A-Za-z0-9:_-]{10,128}|[^\s@]+@[^\s@]+)$/,
      message: 'project-lead: correo o accountId de Jira (vacío = la cuenta del token)',
    }),
  );
  const exists = await api(c, `/project/${key}`).then(
    () => true,
    (e: unknown) => {
      if (e instanceof HttpError && e.status === 404) return false;
      throw e;
    },
  );
  if (exists) fail(`El proyecto ${key} ya existe`);
  const its = await findByName<{ id: string; name: string }>(c, '/issuetypescheme', config.issueTypeScheme.name);
  const ws = await findByName<{ id: number; name: string }>(c, '/workflowscheme', config.workflowScheme.name);
  const absent = [
    ...(its ? [] : [`el esquema de tipos "${config.issueTypeScheme.name}"`]),
    ...(ws ? [] : [`el esquema de workflows "${config.workflowScheme.name}"`]),
  ];
  if (!its || !ws)
    fail(`No existe en Jira ${absent.join(' ni ')}: corre jira-config en modo apply y revisa su resumen`);
  await api(c, '/project', {
    method: 'POST',
    body: {
      key,
      name,
      projectTypeKey: 'software',
      leadAccountId: lead,
      assigneeType: 'UNASSIGNED',
      issueTypeScheme: Number(its.id),
      workflowScheme: Number(ws.id),
    },
  });
  row(
    c,
    `Proyecto ${key}`,
    `creado con ${config.issueTypeScheme.name} y ${config.workflowScheme.name} · responsable ${lead}`,
    true,
  );
}

async function main(): Promise<void> {
  const site = baseUrl(str('base-url', { required: true }), 'base-url');
  const email = str('user-email', { required: true, pattern: /^[^\s@]+@[^\s@]+$/, message: 'user-email inválido' });
  const token = str('api-token', { required: true });
  const mode = str('mode', {
    required: true,
    pattern: /^(plan|apply|create-project)$/,
    message: 'mode debe ser plan | apply | create-project',
  }) as Mode;
  const dir = str('config-dir', { required: true, pattern: /^[A-Za-z0-9._/-]+$/, message: 'config-dir inválido' });
  if (dir.split('/').includes('..')) fail('config-dir no puede salir del repositorio');

  const { config, rules } = loadConfig(dir);
  const c: Ctx = {
    site,
    headers: { authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` },
    apply: mode === 'apply',
    rows: [],
    changes: 0,
    skipped: new Set(),
  };

  try {
    if (mode === 'create-project') await createProject(c, config);
    else {
      const statuses = await syncStatuses(c, config);
      for (const wf of config.workflows) await syncWorkflow(c, wf, statuses);
      const typeIds = await syncIssueTypes(c, config);
      await syncIssueTypeScheme(c, config, typeIds);
      await syncWorkflowScheme(c, config, typeIds);
      await syncAutomation(c, rules);
    }
  } finally {
    await core.summary
      .addHeading(
        `Jira · ${mode === 'plan' ? `plan: ${c.changes} cambio(s)` : mode === 'apply' ? `apply: ${c.changes} cambio(s)` : 'nuevo proyecto'}`,
        3,
      )
      .addTable([['Elemento', 'Resultado'].map((data) => ({ data, header: true })), ...c.rows])
      .write();
    core.setOutput('changes', String(c.changes));
  }
}

run(async () => {
  try {
    await main();
  } catch (e) {
    if (e instanceof HttpError) fail(errMsg(e));
    throw e;
  }
});
