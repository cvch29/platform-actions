import { describe, expect, it } from 'vitest';

import {
  buildWorkflow,
  diffMap,
  diffStatuses,
  diffWorkflow,
  parseConfig,
  ruleUuid,
  shapeOf,
  stableJson,
  workflowStatuses,
} from '../src/model.js';

const statuses = [
  { name: 'Por hacer', category: 'TODO' },
  { name: 'En curso', category: 'IN_PROGRESS' },
  { name: 'En revisión', category: 'IN_PROGRESS' },
  { name: 'Hecho', category: 'DONE' },
];
const workflow = {
  name: 'Plataforma · Subtarea',
  initial: 'Por hacer',
  transitions: [
    { name: 'Iniciar', from: ['Por hacer'], to: 'En curso' },
    { name: 'A revisión', from: ['En curso'], to: 'En revisión' },
    { name: 'Terminar', from: ['En curso', 'En revisión'], to: 'Hecho' },
  ],
};
const raw = () => ({
  statuses: structuredClone(statuses),
  workflows: [structuredClone(workflow)],
  workflowScheme: {
    name: 'WS',
    defaultWorkflow: 'Plataforma · Subtarea',
    issueTypes: { Subtarea: 'Plataforma · Subtarea' },
  },
  issueTypeScheme: { name: 'ITS', defaultIssueType: 'Historia', issueTypes: ['Historia', 'Subtarea'] },
});

describe('jira-config', () => {
  it('parseConfig acepta la configuración de ejemplo', () => {
    const c = parseConfig(raw());
    expect(c.workflows[0]!.transitions).toHaveLength(3);
    expect(workflowStatuses(c.workflows[0]!)).toEqual(['Por hacer', 'En curso', 'En revisión', 'Hecho']);
  });

  it('parseConfig rechaza estados desconocidos, duplicados y referencias rotas', () => {
    const r1 = raw();
    r1.workflows[0]!.transitions[0]!.to = 'Inexistente';
    expect(() => parseConfig(r1)).toThrow(/Inexistente/);
    const r2 = raw();
    r2.statuses.push({ name: 'hecho', category: 'DONE' });
    expect(() => parseConfig(r2)).toThrow(/repetido/);
    const r3 = raw();
    r3.workflowScheme.defaultWorkflow = 'Otro';
    expect(() => parseConfig(r3)).toThrow(/Otro/);
    const r4 = raw();
    r4.issueTypeScheme.defaultIssueType = 'Épica';
    expect(() => parseConfig(r4)).toThrow(/Épica/);
    const r5 = raw();
    r5.statuses[0]!.category = 'CLOSED';
    expect(() => parseConfig(r5)).toThrow(/category/);
  });

  it('parseConfig: tipos de subtarea como objeto', () => {
    const base = raw();
    const r = {
      ...base,
      issueTypeScheme: {
        ...base.issueTypeScheme,
        issueTypes: ['Historia', { name: 'Subtarea', subtask: true }] as unknown[],
      },
    };
    const c = parseConfig(r);
    expect(c.issueTypeScheme.issueTypes).toEqual(['Historia', 'Subtarea']);
    expect(c.issueTypeScheme.subtaskTypes).toEqual(['Subtarea']);
    expect(c.issueTypeScheme.pinnedIds).toEqual({});
    const pinned = parseConfig({
      ...base,
      issueTypeScheme: {
        ...base.issueTypeScheme,
        issueTypes: ['Historia', { name: 'Subtarea', id: '10030' }] as unknown[],
      },
    });
    expect(pinned.issueTypeScheme.pinnedIds).toEqual({ Subtarea: '10030' });
    expect(() =>
      parseConfig({
        ...base,
        issueTypeScheme: {
          ...base.issueTypeScheme,
          issueTypes: ['Historia', { name: 'Subtarea', id: 'abc' }] as unknown[],
        },
      }),
    ).toThrow(/id/);
    r.issueTypeScheme.defaultIssueType = 'Subtarea';
    expect(() => parseConfig(r)).toThrow(/subtarea/);
  });

  it('parseConfig acepta * como origen y rechaza * mezclado', () => {
    const r = raw();
    r.workflows[0]!.transitions.push({ name: 'Reabrir', from: ['*'], to: 'Por hacer' });
    expect(parseConfig(r).workflows[0]!.transitions.at(-1)!.from).toEqual(['*']);
    r.workflows[0]!.transitions.at(-1)!.from = ['*', 'Hecho'];
    expect(() => parseConfig(r)).toThrow(/junto a otros/);
  });

  it('diffStatuses: sin descripción en Jira o categoría como clave no cuenta como cambio', () => {
    const c = { statuses: [{ name: 'Hecho', category: 'DONE' as const, description: 'Terminado' }] };
    expect(diffStatuses(c.statuses, [{ id: '9', name: 'Hecho', statusCategory: 'DONE' }]).unchanged).toBe(1);
    expect(
      diffStatuses(c.statuses, [{ id: '9', name: 'Hecho', statusCategory: 'done', description: 'Terminado' }])
        .unchanged,
    ).toBe(1);
    expect(
      diffStatuses(c.statuses, [{ id: '9', name: 'Hecho', statusCategory: 'DONE', description: 'Otro' }]).update,
    ).toHaveLength(1);
  });

  it('diffStatuses: crear, actualizar categoría y sin cambios', () => {
    const c = parseConfig(raw());
    const d = diffStatuses(c.statuses, [
      { id: '1', name: 'Por hacer', statusCategory: 'TODO' },
      { id: '2', name: 'en curso', statusCategory: 'TODO' },
    ]);
    expect(d.create.map((s) => s.name)).toEqual(['En revisión', 'Hecho']);
    expect(d.update).toEqual([{ name: 'En curso', category: 'IN_PROGRESS', description: undefined, id: '2' }]);
    expect(d.unchanged).toBe(1);
  });

  it('buildWorkflow + shapeOf ida y vuelta sin diferencias', () => {
    const c = parseConfig(raw());
    const wf = c.workflows[0]!;
    const refs = new Map<string, string>();
    const ref = (n: string) => refs.get(n) ?? (refs.set(n, `ref-${refs.size}`), refs.get(n)!);
    const body = buildWorkflow(wf, ref) as unknown as Parameters<typeof shapeOf>[0];
    const name = new Map([...refs].map(([k, v]) => [v, k]));
    const shape = shapeOf({ ...body, id: 'x', version: { id: 'v', versionNumber: 1 } }, (r) => name.get(r)!);
    expect(diffWorkflow(wf, shape)).toEqual([]);
    expect(body.transitions.map((t) => [t.id, t.type])).toEqual([
      ['1', 'INITIAL'],
      ['11', 'DIRECTED'],
      ['21', 'DIRECTED'],
      ['31', 'DIRECTED'],
    ]);
  });

  it('buildWorkflow conserva ids existentes y transiciones globales', () => {
    const wf = {
      ...workflow,
      transitions: [...workflow.transitions, { name: 'Reabrir', from: ['*'], to: 'Por hacer' }],
    };
    const body = buildWorkflow(
      wf,
      (n) => n,
      new Map([
        ['__initial__', '1'],
        ['Terminar', '41'],
      ]),
    ) as {
      transitions: { id: string; name: string; type: string; links: unknown[] }[];
    };
    const byName = Object.fromEntries(body.transitions.map((t) => [t.name, t]));
    expect(byName['Terminar']!.id).toBe('41');
    expect(byName['Iniciar']!.id).toBe('51');
    expect(byName['Reabrir']!.type).toBe('GLOBAL');
    expect(byName['Reabrir']!.links).toEqual([]);
  });

  it('diffWorkflow describe los cambios', () => {
    const wf = parseConfig(raw()).workflows[0]!;
    expect(diffWorkflow(wf, undefined)).toEqual(['nuevo: 4 estados, 3 transiciones']);
    const changes = diffWorkflow(wf, {
      initial: 'Por hacer',
      statuses: ['Por hacer', 'En curso', 'Hecho', 'Bloqueado'],
      transitions: [
        { name: 'Iniciar', from: ['Por hacer'], to: 'En curso' },
        { name: 'Terminar', from: ['En curso'], to: 'Hecho' },
        { name: 'Bloquear', from: ['En curso'], to: 'Bloqueado' },
      ],
    });
    expect(changes).toEqual([
      '+ estado En revisión',
      '- estado Bloqueado',
      '+ transición A revisión (En curso → En revisión)',
      '~ transición Terminar: En curso → Hecho ⇒ En curso, En revisión → Hecho',
      '- transición Bloquear',
    ]);
  });

  it('diffMap, stableJson y ruleUuid', () => {
    expect(diffMap({ '1': 'A', '2': 'B' }, { '1': 'A', '3': 'C' })).toEqual(['2: — → B', '3: C → (por defecto)']);
    expect(stableJson({ b: 1, a: { updated: 'x', c: [2] } })).toBe(stableJson({ a: { c: [2] }, b: 1 }));
    expect(ruleUuid({ rule: { uuid: '0193e1d2-7a1b-7c2d-8e3f-4a5b6c7d8e9f' } })).toBe(
      '0193e1d2-7a1b-7c2d-8e3f-4a5b6c7d8e9f',
    );
    expect(ruleUuid({ name: 'x' })).toBeUndefined();
  });
});
