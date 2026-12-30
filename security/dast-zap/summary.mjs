import { existsSync, readFileSync } from 'node:fs';

const [reportPath, rulesPath] = process.argv.slice(2);
const env = process.env;
const MAX_INSTANCES = 10;

const RISK = { 3: 'Alto', 2: 'Medio', 1: 'Bajo', 0: 'Informativo' };
const CONFIDENCE = { 4: 'Confirmada', 3: 'Alta', 2: 'Media', 1: 'Baja', 0: 'Falso positivo' };
const ACTION = { FAIL: 'FAIL (bloquea)', WARN: 'WARN', IGNORE: 'IGNORE', INFO: 'INFO' };

const text = (s) =>
  String(s ?? '')
    .replace(/<\/p>\s*<p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
const html = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const cell = (s) =>
  html(s)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, '<br>')
    .trim();
const code = (s) => (s ? '`' + String(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`' : '');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

const rules = new Map();
if (rulesPath && existsSync(rulesPath)) {
  for (const line of readFileSync(rulesPath, 'utf8').split('\n')) {
    const [id, action, ...rest] = line.split('\t');
    if (/^\d+$/.test(id || '') && action) rules.set(id, { action: action.trim(), note: rest.join(' ').trim() });
  }
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const alerts = [];
for (const site of report.site || []) {
  for (const a of site.alerts || []) {
    const id = String(a.pluginid ?? a.alertRef ?? '');
    alerts.push({
      id,
      site: site['@name'],
      name: a.alert || a.name,
      risk: Number(a.riskcode ?? 0),
      confidence: Number(a.confidence ?? 0),
      action: rules.get(id)?.action || 'WARN',
      count: Number(a.count ?? (a.instances || []).length),
      cwe: a.cweid && a.cweid !== '-1' ? a.cweid : '',
      desc: text(a.desc),
      solution: text(a.solution),
      otherinfo: text(a.otherinfo),
      reference: text(a.reference),
      instances: a.instances || [],
    });
  }
}
const order = { FAIL: 0, WARN: 1, INFO: 2, IGNORE: 3 };
alerts.sort((x, y) => (order[x.action] ?? 1) - (order[y.action] ?? 1) || y.risk - x.risk || y.count - x.count);

const visible = alerts.filter((a) => a.action !== 'IGNORE');
const blocking = alerts.filter((a) => a.action === 'FAIL');
const byRisk = (r) => visible.filter((a) => a.risk === r).length;
const source =
  env.SOURCE === 'file'
    ? `OpenAPI del repo (\`${env.OAS_TARGET}\`)`
    : env.SOURCE === 'live'
      ? `OpenAPI publicado (\`${env.OAS_TARGET}\`)`
      : '-';

const out = [
  `### DAST · OWASP ZAP (${env.SCAN_TYPE}): ${blocking.length ? `${blocking.length} hallazgo(s) bloqueante(s)` : 'sin hallazgos bloqueantes'}`,
  '',
  '| | |',
  '|---|---|',
  `| Objetivo | ${code(env.TARGET_URL)} |`,
  ...(env.SCAN_TYPE === 'api' ? [`| Contrato | ${source} |`] : []),
  `| ZAP | ${report['@version'] || '-'} |`,
  `| Alertas | Alto ${byRisk(3)} · Medio ${byRisk(2)} · Bajo ${byRisk(1)} · Informativo ${byRisk(0)} |`,
  `| Bloqueantes (FAIL) | ${blocking.length} |`,
  `| Ignoradas por reglas de plataforma | ${alerts.length - visible.length} |`,
  '',
];

if (alerts.length) {
  out.push('#### Alertas', '', '| Riesgo | Alerta | Regla | Acción | Instancias | CWE |', '|---|---|---|---|---|---|');
  for (const a of alerts) {
    out.push(
      `| ${RISK[a.risk] || a.risk} | ${cell(a.name)} | ${a.id} | ${ACTION[a.action] || a.action} | ${a.count} | ${a.cwe ? `[${a.cwe}](https://cwe.mitre.org/data/definitions/${a.cwe}.html)` : '-'} |`,
    );
  }
  out.push('');
  for (const a of visible) {
    out.push(
      `<details><summary>${html(RISK[a.risk] || a.risk)} · ${html(a.name)} (${a.id}) · ${a.count} instancia(s)</summary>`,
      '',
    );
    out.push(
      `**Acción:** ${ACTION[a.action] || a.action}${rules.get(a.id)?.note ? ` ${html(rules.get(a.id).note)}` : ''} · **Confianza:** ${CONFIDENCE[a.confidence] || a.confidence}`,
      '',
    );
    if (a.desc) out.push(`**Descripción:** ${html(clip(a.desc, 800)).replace(/\n+/g, '<br>')}`, '');
    if (a.solution) out.push(`**Solución:** ${html(clip(a.solution, 800)).replace(/\n+/g, '<br>')}`, '');
    if (a.instances.length) {
      out.push('| Método | URL | Parámetro | Evidencia |', '|---|---|---|---|');
      for (const i of a.instances.slice(0, MAX_INSTANCES)) {
        out.push(
          `| ${i.method || '-'} | ${code(clip(i.uri || '', 200))} | ${code(i.param)} | ${code(clip(i.evidence || i.attack || '', 120))} |`,
        );
      }
      if (a.instances.length > MAX_INSTANCES)
        out.push('', `Se muestran ${MAX_INSTANCES} de ${a.instances.length} instancias: el resto está en el reporte.`);
      out.push('');
    }
    if (a.reference) out.push(`**Referencias:** ${html(clip(a.reference.replace(/\n+/g, ' · '), 500))}`, '');
    out.push('</details>', '');
  }
} else {
  out.push('ZAP no reportó alertas.', '');
}

out.push(
  'Las acciones vienen de las reglas de plataforma (`security/dast-zap/rules.tsv`); las reglas que no aparecen ahí son WARN. Reporte HTML completo en el artifact del job.',
);
console.log(out.join('\n'));
