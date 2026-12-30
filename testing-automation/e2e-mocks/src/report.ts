import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface Phase {
  name: string;
  ok: boolean;
  detail: string;
}

export interface TestCase {
  suite: string;
  name: string;
  classname: string;
  seconds: number;
  status: 'ok' | 'failure' | 'error' | 'skipped';
  message: string;
  text: string;
}

export interface Dependency {
  name: string;
  env: string;
  url: string;
  origin: string;
  mock: string;
}

export interface ReportInput {
  stack: string;
  phases: Phase[];
  dependencies: Dependency[];
  service?: { url: string; framework: string; readiness: string; warnings: string[] };
  fuzz: TestCase[];
  karate: TestCase[];
  violations: string[];
  testsLog: string;
}

const MAX_TEXT = 1500;
const MAX_ROWS = 100;

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
const cdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m?.[1] !== undefined ? decode(m[1]) : '';
};

export function parseJUnit(xml: string): TestCase[] {
  const cases: TestCase[] = [];
  const suiteRe = /<testsuite\b([^>]*)>([\s\S]*?)<\/testsuite>/g;
  let suite: RegExpExecArray | null;
  while ((suite = suiteRe.exec(xml))) {
    const suiteName = attr(suite[1] ?? '', 'name');
    const caseRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
    let tc: RegExpExecArray | null;
    while ((tc = caseRe.exec(suite[2] ?? ''))) {
      const head = tc[1] ?? '';
      const body = tc[2] ?? '';
      const fail = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
      const skipped = /<skipped\b/.test(body);
      cases.push({
        suite: suiteName,
        name: attr(head, 'name'),
        classname: attr(head, 'classname'),
        seconds: Number(attr(head, 'time')) || 0,
        status: fail ? (fail[1] === 'error' ? 'error' : 'failure') : skipped ? 'skipped' : 'ok',
        message: fail ? attr(fail[2] ?? '', 'message') : '',
        text: fail ? decode(cdata(fail[3] ?? '')).trim() : '',
      });
    }
  }
  return cases;
}

export function readJUnitDir(dir: string): TestCase[] {
  if (!existsSync(dir)) return [];
  const out: TestCase[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...readJUnitDir(p));
    else if (entry.endsWith('.xml')) out.push(...parseJUnit(readFileSync(p, 'utf8')));
  }
  return out;
}

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cell = (s: string) =>
  html(s)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, '<br>')
    .trim();
const code = (s: string) => (s ? '`' + s.replace(/`/g, "'").replace(/\|/g, '\\|') + '`' : '-');
const clip = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n)}…` : s);
const fence = (s: string) => ['```text', s.replace(/```/g, '` ` `'), '```'];
const firstLine = (s: string) => s.split('\n').find((l) => l.trim()) ?? '';
const LABEL: Record<TestCase['status'], string> = { ok: 'OK', failure: 'Falla', error: 'Error', skipped: 'Omitido' };

function counts(cases: TestCase[]) {
  const bad = cases.filter((c) => c.status === 'failure' || c.status === 'error').length;
  const skipped = cases.filter((c) => c.status === 'skipped').length;
  return `${cases.length - bad - skipped} OK · ${bad} con fallas${skipped ? ` · ${skipped} omitidos` : ''}`;
}

function casesSection(title: string, cases: TestCase[], nameOf: (c: TestCase) => string): string[] {
  if (!cases.length) return [];
  const failed = cases.filter((c) => c.status === 'failure' || c.status === 'error');
  const out = [`#### ${title}`, '', counts(cases), ''];
  if (failed.length) {
    out.push('| Caso | Resultado | Error |', '|---|---|---|');
    for (const c of failed.slice(0, MAX_ROWS)) {
      out.push(`| ${cell(nameOf(c))} | ${LABEL[c.status]} | ${cell(clip(c.message || firstLine(c.text), 300))} |`);
    }
    if (failed.length > MAX_ROWS) out.push('', `Se muestran ${MAX_ROWS} de ${failed.length}.`);
    out.push('');
    for (const c of failed.slice(0, 20)) {
      if (!c.text) continue;
      out.push(`<details><summary>${html(nameOf(c))}</summary>`, '', ...fence(clip(c.text)), '', '</details>', '');
    }
  }
  out.push(
    `<details><summary>Todos los casos (${cases.length})</summary>`,
    '',
    '| Resultado | Caso | Duración |',
    '|---|---|---|',
  );
  for (const c of cases.slice(0, 300))
    out.push(`| ${LABEL[c.status]} | ${cell(nameOf(c))} | ${c.seconds.toFixed(1)} s |`);
  out.push('', '</details>', '');
  return out;
}

export function renderReport(r: ReportInput): string {
  const failed = r.phases.filter((p) => !p.ok);
  const out = [
    `### E2E con mocks · ${r.stack}: ${failed.length ? `${failed.length} fase(s) con fallas` : 'OK'}`,
    '',
    '| | Fase | Resultado |',
    '|---|---|---|',
    ...r.phases.map((p) => `| ${p.ok ? '✅' : '❌'} | ${p.name} | ${cell(p.detail)} |`),
    '',
  ];

  if (r.service || r.dependencies.length) {
    out.push('#### Entorno', '', '| Componente | Detalle |', '|---|---|');
    if (r.service) {
      out.push(
        `| Servicio | ${code(r.service.url)} · ${r.service.framework || 'framework no reconocido'}${r.service.readiness ? ` · health ${code(r.service.readiness)}` : ''} |`,
      );
      for (const w of r.service.warnings) out.push(`| Aviso del perfil | ${cell(w)} |`);
    }
    for (const d of r.dependencies) {
      out.push(
        `| ${cell(d.name)} | ${code(`${d.env}=${d.url}`)} · contrato ${cell(d.origin)} · ${d.mock ? `mock Karate ${code(d.mock)}` : 'respuestas del contrato'} |`,
      );
    }
    out.push('');
  }

  out.push(...casesSection('Fuzz del contrato (Schemathesis)', r.fuzz, (c) => c.name || c.classname));
  out.push(
    ...casesSection('Escenarios Karate', r.karate, (c) => (c.classname ? `${c.classname} · ${c.name}` : c.name)),
  );

  if (r.violations.length) {
    out.push('#### Llamadas fuera de contrato', '', `${r.violations.length} línea(s) de Prism con violaciones.`, '');
    out.push(
      '<details><summary>Violaciones</summary>',
      '',
      ...fence(r.violations.slice(0, 50).join('\n')),
      '',
      '</details>',
      '',
    );
  }

  const tests = r.phases.find((p) => p.name === 'pruebas');
  if (tests && !tests.ok && r.testsLog.trim()) {
    out.push(
      '#### Pruebas del repo',
      '',
      '<details><summary>Últimas líneas del log</summary>',
      '',
      ...fence(r.testsLog.trim()),
      '',
      '</details>',
      '',
    );
  }

  if (failed.length) out.push('Logs completos y reportes en `.e2e/logs` y `.e2e/reports` (artifact del job).');
  return out.join('\n');
}
