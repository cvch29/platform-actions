import { readFileSync } from 'node:fs';

const env = process.env;
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const SENSITIVE = /token|secret|password|passwd|credential|apikey|api_key|auth/i;
const raw = data.item && typeof data.item === 'object' ? data.item : {};
const item = Object.fromEntries(Object.entries(raw).filter(([k]) => !SENSITIVE.test(k)));

const LABELS = {
  criticalCount: 'Críticos',
  highCount: 'Altos',
  mediumCount: 'Medios',
  lowCount: 'Bajos',
  infoCount: 'Informativos',
  informationalCount: 'Informativos',
  bestPracticeCount: 'Buenas prácticas',
};
const ORDER = Object.keys(LABELS);
const RESULT = {
  published: 'Completado y publicado en SSC',
  complete: 'Completado',
  running: 'No terminó',
  started: 'No llegó a consultar el estado',
};

const html = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const code = (s) =>
  s === undefined || s === null || s === '' ? '-' : '`' + String(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`';
const dur = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const pick = (...keys) => keys.map((k) => item[k]).find((v) => v !== undefined && v !== null && v !== '');

const severities = Object.entries(item)
  .filter(([k, v]) => /Count$/.test(k) && k !== 'requestCount' && typeof v === 'number')
  .sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));

const status = pick('scanStatusTypeDescription', 'scanStatusType');
const publish = pick('publishStatusTypeDescription', 'publishStatusType');
const done = ['published', 'complete'].includes(data.result);
const ssc = String(env.SSC_URL || '').replace(/\/+$/, '');

const out = [
  `### DAST · Fortify ScanCentral DAST${data.mode === 'collection' ? ' (colección de Postman)' : ''}: ${done ? 'completado' : status || 'sin estado'}`,
  '',
  '| | |',
  '|---|---|',
  `| Escaneo | ${code(data.name)} (id ${data.scanId ?? '-'}) |`,
  `| Objetivo | ${code(data.target)} |`,
  ...(data.collection ? [`| Colección | ${code(data.collection)} |`] : []),
  ...(data.application ? [`| Aplicación | ${html(data.application)} · ${html(data.applicationVersion)} |`] : []),
  `| Estado | ${html(status ?? '-')} · ${html(publish ?? '-')} |`,
  `| Resultado | ${RESULT[data.result] || html(data.result ?? '-')} |`,
  `| Requests | ${item.requestCount ?? '-'} |`,
  ...(data.elapsedSeconds !== undefined ? [`| Duración | ${dur(data.elapsedSeconds)} |`] : []),
  ...(ssc && data.versionId
    ? [`| SSC | [Hallazgos de la versión ${data.versionId}](${ssc}/html/ssc/version/${data.versionId}/audit) |`]
    : ssc
      ? [`| SSC | ${code(ssc)} |`]
      : []),
  '',
];

if (severities.length) {
  out.push(
    '#### Hallazgos por severidad',
    '',
    `| ${severities.map(([k]) => LABELS[k] || k).join(' | ')} |`,
    `|${severities.map(() => '---').join('|')}|`,
  );
  out.push(`| ${severities.map(([, v]) => v).join(' | ')} |`, '');
} else {
  out.push(
    'ScanCentral DAST no informó conteos por severidad en el resumen del escaneo: revisa los hallazgos en SSC.',
    '',
  );
}

out.push(
  '<details><summary>Resumen del escaneo (ScanCentral DAST)</summary>',
  '',
  '```json',
  JSON.stringify(item, null, 2).replace(/```/g, '` ` `'),
  '```',
  '',
  '</details>',
  '',
);
out.push('Hallazgos, auditoría y política de seguridad: SSC.');
console.log(out.join('\n'));
