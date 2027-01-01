export type Result = 'success' | 'failure' | 'cancelled' | 'skipped' | string;

export interface Step {
  name: string;
  conclusion: string | null;
}

export interface Job {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string | null;
  steps?: Step[];
}

export interface Context {
  event: string;
  ref: string;
  sha: string;
  pr?: number;
  title?: string;
  head?: string;
  base?: string;
  author?: string;
  runNumber: number;
  attempt: number;
  runUrl: string;
  sonar?: Sonar;
}

export interface Sonar {
  status: string;
  url: string;
  detail?: SonarDetail;
  reportUrl?: string;
}

export interface SonarDetail {
  conditions: { name: string; value: string; threshold: string; ok: boolean }[];
  metrics: { name: string; new: string; total: string }[];
  issues: number;
  hotspots: number;
}

export interface PipelineJob {
  key: string;
  name: string;
}

export interface Row {
  key: string;
  name: string;
  result: Result;
  duration: number | null;
  url: string | null;
  failed: { job: string; url: string | null; steps: string[] }[];
  warned: string[];
  reason: string;
}

const ICON: Record<string, string> = {
  success: '✅',
  failure: '❌',
  cancelled: '🚫',
  skipped: '⏭️',
  timed_out: '⏱️',
};

const HINT: Record<string, string> = {
  validation:
    'Configuración del repo y de plataforma, permisos del actor, base de la rama, secretos expuestos o lint de workflows.',
  'pr-lint':
    'Título del PR (Conventional Commits), ticket en título o rama, tamaño del PR, CHANGELOG y commits (formato, firma, sin merge commits).',
  quality: 'Build, pruebas unitarias, cobertura, Quality Gate de Sonar y linters del stack.',
  'deploy-config': 'Helm: lint y render del chart con los values de cada ambiente (GitOps).',
  security:
    'CodeQL, SCA (Dependency Review y Trivy) y mobsfscan en mobile. Los hallazgos están en la pestaña Code scanning del PR.',
};

const GATE: Record<string, string> = { OK: '✅', ERROR: '❌', WARN: '⚠️', NONE: '❔' };

export function sonarDetail(text: string | undefined): SonarDetail | undefined {
  if (!text) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) return undefined;
  const d = raw as Record<string, unknown>;
  const list = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null).slice(0, 30) : [];
  const cell = (v: unknown): string => esc(String(v ?? '—')).slice(0, 80);
  const metrics = list(d.metrics).map((m) => ({ name: cell(m.name), new: cell(m.new), total: cell(m.total) }));
  if (!metrics.length) return undefined;
  return {
    conditions: list(d.conditions).map((c) => ({
      name: cell(c.name),
      value: cell(c.value),
      threshold: cell(c.threshold),
      ok: c.ok === true,
    })),
    metrics,
    issues: Number(d.issues) || 0,
    hotspots: Number(d.hotspots) || 0,
  };
}

function sonarSection(s: Sonar, d: SonarDetail): string[] {
  const out = [
    `### SonarQube · Quality Gate ${GATE[s.status] ?? '❔'} \`${esc(s.status) || 'sin resultado'}\``,
    '',
    `**${d.issues}** issues · **${d.hotspots}** hotspots por revisar · [Abrir en SonarQube](${s.url})${s.reportUrl ? ` · [Descargar reporte](${s.reportUrl})` : ''}`,
    '',
  ];
  if (d.conditions.length)
    out.push(
      '| Condición | Valor | Umbral | Estado |',
      '|---|---:|---:|:---:|',
      ...d.conditions.map((c) => `| ${c.name} | ${c.value} | ${c.threshold} | ${c.ok ? '✅' : '❌'} |`),
      '',
    );
  out.push(
    '| Métrica | Código nuevo | Overall |',
    '|---|---:|---:|',
    ...d.metrics.map((m) => `| ${m.name} | ${m.new} | ${m.total} |`),
    '',
  );
  return out;
}

export function sonar(
  needs: Record<string, { result?: string; outputs?: Record<string, string> }>,
  host: string,
  key: string,
  scope: { pr?: number; ref: string },
): Sonar | undefined {
  const out = Object.values(needs).find(
    (n) => n.outputs?.['sonar-quality-gate'] || n.outputs?.['sonar-dashboard-url'],
  )?.outputs;
  const ran = out !== undefined || needs.quality?.result === 'success' || bad(needs.quality?.result);
  if (!ran) return undefined;
  let url = out?.['sonar-dashboard-url'] ?? '';
  if (!/^https?:\/\/[^\s)]+$/.test(url)) url = '';
  if (!url && /^https?:\/\/[A-Za-z0-9._:-]+(\/[A-Za-z0-9._/-]*)?$/.test(host) && key) {
    const q = new URLSearchParams({ id: key });
    if (scope.pr) q.set('pullRequest', String(scope.pr));
    else q.set('branch', scope.ref);
    url = `${host.replace(/\/+$/, '')}/dashboard?${q.toString()}`;
  }
  if (!url) return undefined;
  const detail = sonarDetail(out?.['sonar-summary']);
  return { status: (out?.['sonar-quality-gate'] ?? '').toUpperCase(), url, ...(detail && { detail }) };
}

const EVENT: Record<string, string> = { schedule: 'nocturna', workflow_dispatch: 'manual' };

export const bad = (r: string | null | undefined): boolean => r === 'failure' || r === 'cancelled' || r === 'timed_out';

export const esc = (s: string): string =>
  s
    .replace(/[|<>`[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function duration(s: number | null): string {
  if (s === null) return '—';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function parseJobs(text: string): PipelineJob[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^([a-z0-9-]+)=(.+)$/.exec(l);
      if (!m) throw new Error(`jobs: línea inválida "${l}" (clave=Nombre)`);
      return { key: m[1]!, name: m[2]!.trim() };
    });
}

export function rows(
  pipeline: PipelineJob[],
  needs: Record<string, { result?: string }>,
  jobs: Job[],
  app: string,
  event: string,
): Row[] {
  const done = jobs.filter((j) => j.status === 'completed');
  const validationBad = bad(needs.validation?.result);
  return pipeline.map(({ key, name }) => {
    const result = needs[key]?.result ?? 'skipped';
    const sub = done.filter((j) => j.name.split(' / ').includes(name));
    const starts = sub.map((j) => Date.parse(j.started_at ?? '')).filter((n) => !Number.isNaN(n));
    const ends = sub.map((j) => Date.parse(j.completed_at ?? '')).filter((n) => !Number.isNaN(n));
    const failedJobs = sub.filter((j) => bad(j.conclusion));
    let reason = '';
    if (result === 'skipped') {
      if (validationBad) reason = 'No corrió: falló la validación';
      else if ((key === 'quality' || key === 'security' || key === 'deploy-config') && app === 'false')
        reason = 'Sin cambios en la app: no aplica';
      else if ((key === 'quality' || key === 'security' || key === 'deploy-config') && bad(needs['pr-lint']?.result))
        reason = 'No corrió: falló PR lint (título, ticket o checklist)';
      else if (key === 'pr-lint' && event !== 'pull_request') reason = 'Solo en eventos de PR';
      else reason = 'Omitido por condición del pipeline';
    }
    return {
      key,
      name,
      result,
      duration: starts.length && ends.length ? Math.round((Math.max(...ends) - Math.min(...starts)) / 1000) : null,
      url: (failedJobs[0] ?? sub[0])?.html_url ?? null,
      failed: failedJobs.map((j) => ({
        job: j.name.split(' / ').at(-1) ?? j.name,
        url: j.html_url,
        steps: (j.steps ?? []).filter((s) => bad(s.conclusion)).map((s) => s.name),
      })),
      warned: sub
        .filter((j) => j.conclusion === 'success')
        .flatMap((j) => (j.steps ?? []).filter((s) => s.conclusion === 'failure').map((s) => s.name)),
      reason,
    };
  });
}

export function passed(needs: Record<string, { result?: string }>): boolean {
  return (
    needs.validation?.result === 'success' &&
    Object.values(needs).every((n) => n.result === 'success' || n.result === 'skipped')
  );
}

function detail(r: Row): string {
  if (r.failed.length)
    return `Falló: ${r.failed.map((f) => (f.steps.length ? `${esc(f.job)} → ${f.steps.map(esc).join(', ')}` : esc(f.job))).join('; ')}`;
  if (r.reason) return r.reason;
  if (r.warned.length) return `⚠️ Con avisos: ${r.warned.map(esc).join(', ')}`;
  return '—';
}

export function render(rs: Row[], ok: boolean, ctx: Context, withJobs: boolean): string {
  const failed = rs.filter((r) => bad(r.result));
  const out: string[] = [`## PR gate · ${ok ? '✅ Aprobado' : '❌ Bloqueado'}`, ''];
  const sha = `\`${ctx.sha.slice(0, 7)}\``;
  if (ctx.pr)
    out.push(
      `**PR #${ctx.pr}** · ${esc(ctx.title ?? '')} · por @${esc(ctx.author ?? '')}  `,
      `\`${esc(ctx.head ?? '')}\` → \`${esc(ctx.base ?? '')}\` · commit ${sha}`,
    );
  else out.push(`**Ejecución ${EVENT[ctx.event] ?? esc(ctx.event)}** · rama \`${esc(ctx.ref)}\` · commit ${sha}`);
  out.push('');
  if (ok && ctx.pr)
    out.push(
      'Todos los jobs obligatorios pasaron o no aplican; el PR puede fusionarse cuando tenga las aprobaciones requeridas.',
    );
  else if (ok) out.push('Todos los jobs pasaron o no aplican.');
  else if (failed.length)
    out.push(
      `${failed.length} job(s) fallaron: ${failed.map((r) => r.name).join(', ')}. Corrige y vuelve a hacer push o relánzalos.`,
    );
  else out.push('Un job no terminó correctamente.');
  if (ctx.sonar && !ctx.sonar.detail)
    out.push(
      '',
      `**SonarQube** · Quality Gate ${ctx.sonar.status ? `${GATE[ctx.sonar.status] ?? '❔'} \`${esc(ctx.sonar.status)}\`` : 'sin resultado'} · [Abrir análisis](${ctx.sonar.url})`,
    );
  out.push('', '| Job | Resultado | Duración | Detalle |', '|---|---|---|---|');
  for (const r of rs)
    out.push(
      `| ${r.url ? `[${r.name}](${r.url})` : r.name} | ${ICON[r.result] ?? '❔'} ${r.result} | ${duration(r.duration)} | ${detail(r)} |`,
    );
  out.push('');
  if (failed.length) {
    out.push('### Qué revisar', '');
    for (const r of failed) {
      out.push(`- **${r.name}**: ${HINT[r.key] ?? 'Revisa el log del job.'}`);
      for (const f of r.failed)
        out.push(
          `  - ${f.url ? `[${esc(f.job)}](${f.url})` : esc(f.job)}${f.steps.length ? `: ${f.steps.map(esc).join(', ')}` : ''}`,
        );
    }
    out.push('');
  }
  if (ctx.sonar?.detail) out.push(...sonarSection(ctx.sonar, ctx.sonar.detail));
  if (!withJobs) out.push('_Sin detalle de jobs: el token no pudo leer el run (requiere actions read)._', '');
  out.push(`Run [#${ctx.runNumber}](${ctx.runUrl}) · intento ${ctx.attempt}`);
  return out.join('\n');
}
