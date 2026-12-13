import { XMLParser } from 'fast-xml-parser';

export interface Failure {
  suite: string;
  name: string;
  message: string;
  file?: string;
}

export interface Tests {
  total: number;
  failed: number;
  skipped: number;
  time: number;
  failures: Failure[];
  results: Record<string, 'p' | 'f'>;
}

export interface Coverage {
  covered: number;
  total: number;
}

type Node = Record<string, unknown>;

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  isArray: (name) => ['testsuite', 'testcase', 'counter', 'failure', 'error'].includes(name),
});

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const arr = (v: unknown): Node[] => (Array.isArray(v) ? (v as Node[]) : v ? [v as Node] : []);

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const n = v as Node;
    return String(n.message ?? n['#text'] ?? '');
  }
  return '';
}

function suites(root: Node): Node[] {
  const out: Node[] = [];
  const walk = (n: Node): void => {
    for (const s of arr(n.testsuite)) {
      out.push(s);
      walk(s);
    }
  };
  walk(root.testsuites ? (root.testsuites as Node) : root);
  return out;
}

export function parseJUnit(content: string): Tests {
  const r: Tests = { total: 0, failed: 0, skipped: 0, time: 0, failures: [], results: {} };
  for (const s of suites(xml.parse(content) as Node)) {
    for (const tc of arr(s.testcase)) {
      r.total++;
      r.time += num(tc.time);
      const id = `${String(tc.classname ?? s.name ?? '')}.${String(tc.name ?? '')}`.replace(/^\./, '');
      const bad = [...arr(tc.failure), ...arr(tc.error)];
      if (bad.length) {
        r.failed++;
        r.results[id] = 'f';
        r.failures.push({
          suite: String(s.name ?? ''),
          name: id,
          message: (text(bad[0]) || 'sin mensaje').trim().split('\n')[0]!.slice(0, 500),
          ...(tc.file ? { file: String(tc.file) } : {}),
        });
      } else if ('skipped' in tc) r.skipped++;
      else r.results[id] ??= 'p';
    }
  }
  return r;
}

export function parseXmlCoverage(content: string): Coverage | null {
  const doc = xml.parse(content) as Node;
  const report = doc.report as Node | undefined;
  if (report) {
    const line = arr(report.counter).find((c) => c.type === 'LINE');
    if (!line) return null;
    const covered = num(line.covered);
    return { covered, total: covered + num(line.missed) };
  }
  const cob = doc.coverage as Node | undefined;
  if (cob) {
    if ('lines-valid' in cob) return { covered: num(cob['lines-covered']), total: num(cob['lines-valid']) };
    if ('line-rate' in cob) return { covered: Math.round(num(cob['line-rate']) * 10000), total: 10000 };
  }
  return null;
}

export function parseLcov(content: string): Coverage {
  let covered = 0;
  let total = 0;
  for (const l of content.split('\n')) {
    if (l.startsWith('LF:')) total += num(l.slice(3));
    else if (l.startsWith('LH:')) covered += num(l.slice(3));
  }
  return { covered, total };
}

export function parseGoCover(content: string): Coverage {
  const blocks = new Map<string, { n: number; hit: boolean }>();
  for (const l of content.split('\n')) {
    const m = /^(.+:\d+\.\d+,\d+\.\d+) (\d+) (\d+)$/.exec(l.trim());
    if (!m) continue;
    const prev = blocks.get(m[1]!);
    blocks.set(m[1]!, { n: +m[2]!, hit: (prev?.hit ?? false) || +m[3]! > 0 });
  }
  let covered = 0;
  let total = 0;
  for (const b of blocks.values()) {
    total += b.n;
    if (b.hit) covered += b.n;
  }
  return { covered, total };
}

export function parseCoverage(content: string): Coverage | null {
  const head = content.trimStart().slice(0, 200);
  if (head.startsWith('mode:')) return parseGoCover(content);
  if (head.startsWith('<')) return parseXmlCoverage(content);
  if (/^(TN|SF):/m.test(head)) return parseLcov(content);
  return null;
}

export const pct = (c: Coverage): number => (c.total ? Math.round((c.covered / c.total) * 1000) / 10 : 0);
