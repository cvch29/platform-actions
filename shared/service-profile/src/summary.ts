import type { ServiceProfile } from '@platform-actions/lib/framework';

const LABELS: Record<string, string> = { spring: 'Spring Boot', quarkus: 'Quarkus', node: 'Node.js', go: 'Go' };

const code = (v: string) =>
  v ? `<code>${v.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</code>` : '—';

export function summaryRows(p: ServiceProfile): string[][] {
  return [
    ['Framework', LABELS[p.framework] ?? '—'],
    ['Readiness', code(p.readinessPath)],
    ['Liveness', code(p.livenessPath)],
    ['OpenAPI publicado', code(p.openapiPath)],
    ['OpenAPI del repo', code(p.openapiFile)],
    ['Puerto', code(p.portEnv)],
    ['Configuración leída', code(p.config)],
  ];
}
