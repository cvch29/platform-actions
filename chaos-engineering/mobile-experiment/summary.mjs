import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [experimentPath, reportsDir] = process.argv.slice(2);
const env = process.env;
const exp = JSON.parse(readFileSync(experimentPath, 'utf8'));

const HINTS = {
  app_not_crashed: 'Crash o ANR: revisa Crashlytics y el video de la sesión en Kobiton',
  state_preserved:
    'El estado se perdió al recrear la pantalla: guárdalo (SavedStateHandle, rememberSaveable, persistencia)',
  user_feedback_visible:
    'La app no mostró el aviso: revisa el manejo de errores y que el id coincida con ui.feedback del perfil',
  operation_not_duplicated: 'La operación se aplicó dos veces: revisa reintentos automáticos e idempotencia',
  recovery_successful: 'La app no se recuperó al terminar el fallo: revisa reintentos y que el error no quede fijo',
};
const STATE = { passed: 'OK', failed: 'Falla', pending: 'Omitido', skipped: 'Omitido' };

const html = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const cell = (s, n = 400) => {
  const t = html(s)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const code = (s) => (s ? '`' + String(s).replace(/`/g, "'").replace(/\|/g, '\\|') + '`' : '-');
const dur = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};

function hint(error) {
  const m = /^([a-z_]+):/.exec(error || '');
  if (m && HINTS[m[1]]) return { assertion: m[1], hint: HINTS[m[1]] };
  if (/no está visible/.test(error || ''))
    return {
      assertion: '-',
      hint: 'Un id del perfil no aparece en pantalla: revisa mobile-apps/<app>.yaml y los ids de la app',
    };
  if (/timeout|Timeout/.test(error || ''))
    return { assertion: '-', hint: 'Tiempo agotado: revisa el video de la sesión y la disponibilidad del dispositivo' };
  return { assertion: '-', hint: 'Revisa el detalle del paso y el video de la sesión' };
}

const results = existsSync(reportsDir)
  ? readdirSync(reportsDir)
      .filter((f) => /^chaos-.*\.json$/.test(f))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(reportsDir, f), 'utf8')))
  : [];

const params = Object.entries(exp.fault?.parameters || {})
  .map(([k, v]) => `${k}=${v}`)
  .join(', ');
const verdict = env.VERDICT || 'Fail';
const out = [
  `### Chaos móvil · ${exp.id} ${exp.name} · ${env.PLATFORM}: ${verdict}`,
  '',
  '| | |',
  '|---|---|',
  `| Experimento | ${exp.id} ${cell(exp.name)}${exp.description ? ` · ${cell(exp.description)}` : ''} |`,
  `| App | ${code(exp.app?.id)} · build ${code(env.KOBITON_APP)} |`,
  `| Modalidad | ${exp.mode === 'whitebox' ? 'whitebox (Chaos SDK)' : 'blackbox (Appium)'} |`,
  `| Fallo | ${code(exp.fault?.type)}${params ? ` (${cell(params)})` : ''} |`,
  `| Ejecución | ${exp.duration_seconds} s × ${exp.repetitions} repeticiones |`,
  `| Assertions | ${(exp.assertions || []).map(code).join(' · ')} |`,
  `| Dispositivos | pool ${code(env.DEVICES)} · hasta ${exp.safety?.max_parallel_devices ?? 1} en paralelo |`,
  `| Seguridad | rollback ${exp.safety?.rollback_on_failure ? 'sí' : 'no'} · kill switch ${exp.safety?.kill_switch ? 'sí' : 'no'} |`,
  '',
];

if (!results.length) {
  out.push(
    `La suite no generó reportes (código ${env.RC ?? '?'}): la sesión no arrancó o se cortó. Revisa el log del step, las credenciales de Kobiton y la disponibilidad del pool.`,
  );
  console.log(out.join('\n'));
  process.exit(0);
}

out.push(
  '#### Dispositivos',
  '',
  '| Dispositivo | SO | Resultado | Pasos OK | Duración | Sesión Kobiton |',
  '|---|---|---|---|---|---|',
);
for (const r of results) {
  const steps = r.steps || [];
  const ok = steps.filter((s) => s.state === 'passed').length;
  const total = steps.reduce((a, s) => a + (s.ms || 0), 0);
  const session = /^\d+$/.test(String(r.session || ''))
    ? `[${r.session}](https://portal.kobiton.com/sessions/${r.session})`
    : code(r.session);
  out.push(
    `| ${cell(r.device || '-')} | ${cell([r.platform, r.platformVersion].filter(Boolean).join(' '))} | ${r.verdict} | ${ok}/${steps.length} | ${total ? dur(total) : '-'} | ${session} |`,
  );
}
out.push('');

const failures = results.flatMap((r) =>
  (r.steps || []).filter((s) => s.state === 'failed').map((s) => ({ device: r.device, ...s })),
);
if (failures.length) {
  out.push(
    '#### Pasos con falla',
    '',
    '| Dispositivo | Paso | Assertion | Error | Qué revisar |',
    '|---|---|---|---|---|',
  );
  for (const f of failures) {
    const h = hint(f.error);
    out.push(
      `| ${cell(f.device || '-')} | ${cell(f.title)} | ${code(h.assertion === '-' ? '' : h.assertion)} | ${cell(f.error)} | ${cell(h.hint)} |`,
    );
  }
  out.push('', 'Tras la falla, la suite omite las repeticiones restantes y hace el rollback del dispositivo.', '');
}

for (const r of results) {
  out.push(
    `<details><summary>Pasos · ${html(r.device || 'dispositivo')}</summary>`,
    '',
    '| Paso | Resultado | Duración | Detalle |',
    '|---|---|---|---|',
  );
  for (const s of r.steps || [])
    out.push(
      `| ${cell(s.title)} | ${STATE[s.state] || cell(s.state)} | ${s.ms ? dur(s.ms) : '-'} | ${cell(s.error || '', 600)} |`,
    );
  out.push('', '</details>', '');
}

out.push('Reportes de la suite en el artifact del job. Videos y logs de cada sesión en Kobiton.');
console.log(out.join('\n'));
