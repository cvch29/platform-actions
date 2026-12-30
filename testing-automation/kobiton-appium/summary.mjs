import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const env = process.env;
const sanitize = (s) => s.replace(/[^A-Za-z0-9._-]+/g, '_');
const secrets = [env.QA_EMAIL, env.QA_PASSWORD, env.KOBITON_API_KEY]
  .filter((s) => s && s.length >= 4)
  .flatMap((s) => [s, sanitize(s)]);

const scrub = (s) => secrets.reduce((acc, x) => acc.split(x).join('***'), String(s ?? ''));
const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag || '');
  return m ? decode(m[1]) : '';
};
const html = (s) => scrub(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cell = (s, n = 300) => {
  const t = html(s)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const code = (s) => (s ? '`' + scrub(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`' : '-');
const dur = (sec) => {
  const s = Math.round(sec || 0);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};
const firstLine = (s) =>
  (
    String(s || '')
      .split('\n')
      .find((l) => l.trim()) || ''
  ).trim();

const files = existsSync(dir) ? readdirSync(dir) : [];
const sessions = new Map();
for (const f of files.filter((f) => /^session-.*\.json$/.test(f))) {
  try {
    const s = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    sessions.set(String(s.cid), s);
  } catch {}
}
const evidence = existsSync(join(dir, 'failures'))
  ? readdirSync(join(dir, 'failures')).filter((f) => f.endsWith('.png'))
  : [];

const devices = [];
for (const f of files.filter((f) => /^results-.*\.xml$/.test(f)).sort()) {
  const cid = f.replace(/^results-|\.xml$/g, '');
  const xml = readFileSync(join(dir, f), 'utf8');
  const session = sessions.get(cid) || {};
  const tests = [];
  let capsProp = '';
  const suiteRe = /<testsuite\b([^>]*)>([\s\S]*?)<\/testsuite>/g;
  let suite;
  while ((suite = suiteRe.exec(xml))) {
    const suiteName = attr(suite[1], 'name');
    capsProp ||= attr(/<property\s+name="capabilities"[^>]*>/.exec(suite[2])?.[0], 'value');
    const caseRe = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
    let tc;
    while ((tc = caseRe.exec(suite[2]))) {
      const body = tc[2] || '';
      const fail = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body);
      tests.push({
        suite: suiteName,
        name: attr(tc[1], 'name'),
        seconds: Number(attr(tc[1], 'time')) || 0,
        status: fail ? 'Falla' : /<skipped\b/.test(body) ? 'Omitido' : 'OK',
        message: fail ? attr(fail[2], 'message') : '',
        stack: fail ? decode(fail[3] || '').trim() : '',
      });
    }
  }
  devices.push({ cid, device: session.device || capsProp || `worker ${cid}`, session, tests });
}

const all = devices.flatMap((d) => d.tests.map((t) => ({ ...t, device: d.device })));
const failed = all.filter((t) => t.status === 'Falla');
const skipped = all.filter((t) => t.status === 'Omitido').length;
const total = all.reduce((a, t) => a + t.seconds, 0);

const out = [
  `### E2E móvil · Kobiton · ${env.PLATFORM} · suite ${env.SUITE}: ${!all.length ? 'sin resultados' : failed.length ? 'con fallas' : 'OK'}`,
  '',
  '| | |',
  '|---|---|',
  `| Build | ${code(env.KOBITON_APP)} |`,
  `| Pool de dispositivos | ${code(env.DEVICES)} |`,
  `| Dispositivos | ${devices.length} |`,
  `| Tests | ${all.length - failed.length - skipped} OK · ${failed.length} con fallas${skipped ? ` · ${skipped} omitidos` : ''} |`,
  `| Duración acumulada | ${dur(total)} |`,
  '',
];

if (!devices.length) {
  out.push(
    `WebdriverIO no generó reportes JUnit (código ${env.RC ?? '?'}): la sesión no arrancó. Revisa el log del step, las credenciales de Kobiton, el build y la disponibilidad del pool.`,
  );
  console.log(out.join('\n'));
  process.exit(0);
}

out.push(
  '#### Dispositivos',
  '',
  '| Dispositivo | SO | OK | Fallas | Duración | Sesión Kobiton |',
  '|---|---|---|---|---|---|',
);
for (const d of devices) {
  const bad = d.tests.filter((t) => t.status === 'Falla').length;
  const ok = d.tests.filter((t) => t.status === 'OK').length;
  const s = d.session.session;
  const link = /^\d+$/.test(String(s || '')) ? `[${s}](https://portal.kobiton.com/sessions/${s})` : code(s);
  const os = [d.session.platform || env.PLATFORM, d.session.platformVersion].filter(Boolean).join(' ');
  out.push(
    `| ${cell(d.device)} | ${cell(os)} | ${ok} | ${bad} | ${dur(d.tests.reduce((a, t) => a + t.seconds, 0))} | ${link} |`,
  );
}
out.push('');

if (failed.length) {
  out.push('#### Tests con falla', '', '| Dispositivo | Suite | Test | Error | Captura |', '|---|---|---|---|---|');
  for (const t of failed) {
    const prefix = sanitize(`${t.device}-${t.name}`).slice(0, 120);
    const shots = evidence.filter((e) => e.startsWith(prefix));
    out.push(
      `| ${cell(t.device)} | ${cell(t.suite)} | ${cell(t.name)} | ${cell(t.message || firstLine(t.stack))} | ${shots.length ? shots.map((e) => code(`failures/${e}`)).join('<br>') : '-'} |`,
    );
  }
  out.push('');
  for (const t of failed.slice(0, 20)) {
    if (!t.stack) continue;
    out.push(
      `<details><summary>${html(t.device)} · ${html(t.name)}</summary>`,
      '',
      '```text',
      scrub(t.stack.slice(0, 2000)).replace(/```/g, '` ` `'),
      '```',
      '',
      '</details>',
      '',
    );
  }
}

for (const d of devices) {
  out.push(
    `<details><summary>Tests · ${html(d.device)} (${d.tests.length})</summary>`,
    '',
    '| Resultado | Suite | Test | Duración |',
    '|---|---|---|---|',
  );
  for (const t of d.tests) out.push(`| ${t.status} | ${cell(t.suite)} | ${cell(t.name)} | ${dur(t.seconds)} |`);
  out.push('', '</details>', '');
}

out.push(
  'JUnit, capturas y page source de cada falla en el artifact del job. Videos y logs de cada sesión en Kobiton.',
);
console.log(out.join('\n'));
