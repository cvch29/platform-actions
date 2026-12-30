import { readFileSync } from 'node:fs';

const env = process.env;
const MAX_ROWS = 200;
const run = JSON.parse(readFileSync(process.argv[2], 'utf8')).run || {};
const secret = env.FUNCTION_KEY || '';

const scrub = (s) => {
  let out = String(s ?? '');
  if (secret) out = out.split(secret).join('***');
  return out;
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
const ms = (n) => (typeof n === 'number' ? (n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`) : '-');

function path(url) {
  if (!url) return '';
  if (typeof url === 'string') {
    try {
      return new URL(url).pathname;
    } catch {
      return url.split('?')[0];
    }
  }
  const segments = Array.isArray(url.path) ? url.path : [];
  return `/${segments.join('/')}`;
}

const stats = run.stats || {};
const timings = run.timings || {};
const total = (k) => stats[k]?.total ?? 0;
const failedOf = (k) => stats[k]?.failed ?? 0;

const isScriptError = (f) => !['AssertionError', 'AssertionFailure'].includes(f.error?.name) && f.at !== 'request';
const scriptFailed = new Set((run.failures || []).filter(isScriptError).map((f) => f.source?.id));

const executions = (run.executions || []).map((e) => {
  const assertions = e.assertions || [];
  const bad = assertions.filter((a) => a.error);
  const status = e.requestError
    ? 'Error'
    : bad.length
      ? 'Falla'
      : scriptFailed.has(e.item?.id)
        ? 'Error de script'
        : 'OK';
  return {
    name: e.item?.name || '(sin nombre)',
    method: e.request?.method || '-',
    path: path(e.request?.url),
    code: e.response?.code,
    reason: e.response?.status,
    time: e.response?.responseTime,
    size: e.response?.responseSize,
    passed: assertions.length - bad.length,
    total: assertions.length,
    status,
    requestError: e.requestError?.message || e.requestError?.code || '',
    failed: bad.map((a) => ({ test: a.assertion, message: a.error?.message || a.error?.name || '' })),
  };
});

const okRequests = executions.filter((e) => e.status === 'OK').length;
const failedRequests = executions.length - okRequests;
const out = [
  `### Newman · smoke · ${env.ENVIRONMENT}: ${failedRequests || failedOf('assertions') || failedOf('requests') ? 'con fallas' : 'OK'}`,
  '',
  '| | |',
  '|---|---|',
  `| Colección | ${code(env.COLLECTION)} |`,
  `| Requests | ${total('requests') - failedOf('requests')} de ${total('requests')} respondieron${failedRequests ? ` · ${failedRequests} con fallas` : ''} |`,
  `| Pruebas (\`pm.test\`) | ${total('assertions') - failedOf('assertions')} de ${total('assertions')} OK |`,
  ...(failedOf('testScripts') || failedOf('prerequestScripts')
    ? [`| Scripts con error | ${failedOf('testScripts')} test · ${failedOf('prerequestScripts')} pre-request |`]
    : []),
  `| Tiempo de respuesta | promedio ${ms(timings.responseAverage)} · mín ${ms(timings.responseMin)} · máx ${ms(timings.responseMax)} |`,
  `| Duración | ${ms((timings.completed || 0) - (timings.started || 0))} |`,
  '',
];

if (executions.length) {
  out.push(
    '#### Requests',
    '',
    '| Resultado | Request | Método | Ruta | Código | Tiempo | Pruebas |',
    '|---|---|---|---|---|---|---|',
  );
  for (const e of executions.slice(0, MAX_ROWS)) {
    out.push(
      `| ${e.status} | ${cell(e.name)} | ${e.method} | ${code(e.path)} | ${e.code ? `${e.code} ${cell(e.reason || '')}`.trim() : '-'} | ${ms(e.time)} | ${e.passed}/${e.total} |`,
    );
  }
  if (executions.length > MAX_ROWS)
    out.push('', `Se muestran ${MAX_ROWS} de ${executions.length}: el resto está en el reporte JSON del artifact.`);
  out.push('');
}

const problems = executions.filter((e) => e.status !== 'OK');
if (problems.length) {
  out.push('#### Fallas', '', '| Request | Código | Prueba | Error |', '|---|---|---|---|');
  for (const e of problems.slice(0, MAX_ROWS)) {
    if (e.requestError) out.push(`| ${cell(e.name)} | - | (sin respuesta) | ${cell(e.requestError)} |`);
    for (const f of e.failed) out.push(`| ${cell(e.name)} | ${e.code ?? '-'} | ${cell(f.test)} | ${cell(f.message)} |`);
  }
  out.push('');
}

const scriptErrors = (run.failures || []).filter(isScriptError);
if (scriptErrors.length) {
  out.push(
    '<details><summary>Errores de scripts de la colección</summary>',
    '',
    '| Request | Dónde | Error |',
    '|---|---|---|',
  );
  for (const f of scriptErrors.slice(0, 50))
    out.push(
      `| ${cell(f.source?.name)} | ${cell(f.at)} | ${cell(`${f.error?.name || ''}: ${f.error?.message || ''}`)} |`,
    );
  out.push('', '</details>', '');
}

out.push(
  'Reportes JUnit y JSON en el artifact del job. El JSON incluye las respuestas completas: revísalo antes de compartirlo.',
);
console.log(out.join('\n'));
