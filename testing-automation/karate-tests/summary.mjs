import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const env = process.env;
const MAX_ERROR = 600;
const MAX_ROWS = 300;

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
const code = (s) =>
  '`' +
  String(s ?? '')
    .replace(/`/g, "'")
    .replace(/\|/g, '\\|') +
  '`';
const secs = (ms) =>
  ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${(ms / 1000).toFixed(1)} s`;

function clip(s) {
  const text = String(s ?? '').trim();
  return text.length > MAX_ERROR ? `${text.slice(0, MAX_ERROR)}…` : text;
}

const summary = JSON.parse(readFileSync(join(dir, 'karate-summary-json.txt'), 'utf8'));

const scenarios = [];
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()) {
  let features;
  try {
    features = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    continue;
  }
  if (!Array.isArray(features)) continue;
  for (const feature of features) {
    let background = [];
    for (const el of feature.elements || []) {
      if (el.type === 'background') {
        background = el.steps || [];
        continue;
      }
      const steps = [...background, ...(el.steps || [])];
      background = [];
      const failedStep = steps.find((s) => s.result?.status === 'failed');
      const skipped = steps.length > 0 && steps.every((s) => s.result?.status === 'skipped');
      scenarios.push({
        feature: feature.uri || feature.name,
        name: el.name || '(sin nombre)',
        line: el.line,
        tags: (el.tags || []).map((t) => t.name).filter((t) => !['@smoke', '@regression'].includes(t)),
        status: failedStep ? 'Falla' : skipped ? 'Omitido' : 'OK',
        ms: steps.reduce((acc, s) => acc + (s.result?.duration || 0), 0) / 1e6,
        step: failedStep ? `${failedStep.keyword || '*'} ${failedStep.name}`.trim() : '',
        error: failedStep ? clip(failedStep.result?.error_message) : '',
      });
    }
  }
}

const passed = summary.scenariosPassed || 0;
const failed = summary.scenariosfailed || 0;
const out = [
  `### Karate · ${env.SUITE} · ${env.ENVIRONMENT}: ${failed ? 'con fallas' : 'OK'}`,
  '',
  '| | |',
  '|---|---|',
  `| Suites | ${String(env.TEST_SUITE || '')
    .split(',')
    .filter(Boolean)
    .map((s) => code(`services/${s}`))
    .join(' · ')} |`,
  `| Escenarios | ${passed + failed} (${passed} OK, ${failed} con fallas) |`,
  `| Features | ${summary.featuresPassed || 0} OK, ${summary.featuresFailed || 0} con fallas, ${summary.featuresSkipped || 0} sin escenarios @${env.SUITE} |`,
  `| Duración | ${secs(summary.elapsedTime || 0)} |`,
  `| Karate | ${summary.version || '-'} · ${summary.threads || '-'} hilos |`,
  '',
];

const features = (summary.featureSummary || [])
  .slice()
  .sort((a, b) => Number(b.failed) - Number(a.failed) || a.relativePath.localeCompare(b.relativePath));
if (features.length) {
  out.push('#### Features', '', '| Feature | Escenarios | OK | Fallas | Duración |', '|---|---|---|---|---|');
  for (const f of features) {
    out.push(
      `| ${code(f.relativePath)}<br>${cell(f.name)} | ${f.scenarioCount} | ${f.passedCount} | ${f.failedCount} | ${secs(f.durationMillis || 0)} |`,
    );
  }
  out.push('');
}

const failures = scenarios.filter((s) => s.status === 'Falla');
if (failures.length) {
  out.push('#### Escenarios con fallas', '', '| Escenario | Paso | Error |', '|---|---|---|');
  for (const s of failures) {
    out.push(`| ${code(`${s.feature}:${s.line}`)}<br>${cell(s.name)} | ${cell(s.step)} | ${cell(s.error)} |`);
  }
  out.push('');
}

if (scenarios.length) {
  out.push(`<details><summary>Todos los escenarios (${scenarios.length})</summary>`, '');
  out.push('| Resultado | Feature | Escenario | Tags | Duración |', '|---|---|---|---|---|');
  for (const s of scenarios.slice(0, MAX_ROWS)) {
    out.push(
      `| ${s.status} | ${code(`${s.feature}:${s.line}`)} | ${cell(s.name)} | ${s.tags.map(code).join(' ')} | ${secs(s.ms)} |`,
    );
  }
  if (scenarios.length > MAX_ROWS)
    out.push('', `Se muestran ${MAX_ROWS} de ${scenarios.length}: el resto está en el reporte HTML del artifact.`);
  out.push('', '</details>', '');
}

out.push('Reporte HTML completo (`karate-summary.html`) en el artifact de reportes del job.');
console.log(out.join('\n'));
