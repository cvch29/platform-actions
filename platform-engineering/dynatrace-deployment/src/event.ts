export interface Deployment {
  service: string;
  version: string;
  environment: string;
  repository: string;
  sha: string;
  runUrl: string;
  actor: string;
}

export function selector(template: string, d: Pick<Deployment, 'service' | 'environment'>): string {
  const out = template.replace(/\{\{\s*(service|environment)\s*\}\}/g, (_m, k: 'service' | 'environment') => d[k]);
  if (/\{\{/.test(out)) throw new Error('entity-selector solo admite {{service}} y {{environment}}');
  return out;
}

export function deploymentEvent(d: Deployment, entitySelector: string) {
  return {
    eventType: 'CUSTOM_DEPLOYMENT',
    title: `Deploy ${d.service} ${d.version} (${d.environment})`,
    entitySelector,
    properties: {
      'dt.event.deployment.name': `${d.service} ${d.version}`,
      'dt.event.deployment.version': d.version,
      'dt.event.deployment.release_stage': d.environment,
      'dt.event.deployment.release_product': d.service,
      'dt.event.deployment.ci_back_link': d.runUrl,
      'dt.event.deployment.project': d.repository,
      'dt.event.deployment.remediation_action_link': d.runUrl,
      'git.commit': d.sha,
      'deployed.by': d.actor,
    },
  };
}

export interface Problem {
  displayId: string;
  title: string;
  severityLevel: string;
  status: string;
  startTime: number;
}

export function blocking(problems: Problem[], since: number, severities: string[]): Problem[] {
  const s = severities.map((x) => x.toUpperCase());
  return problems.filter(
    (p) => p.status === 'OPEN' && p.startTime >= since && (!s.length || s.includes(p.severityLevel)),
  );
}
