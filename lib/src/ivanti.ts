export type Vars = Record<string, string>;

export const DEFAULT_OPEN_FIELDS = {
  Subject: '[{{environment}}] {{service}} {{version}}',
  Description:
    'Despliegue automatizado de {{service}} {{version}} en {{environment}}.\n\n{{description}}\n\nRepositorio: {{repository}}\nCommit: {{sha}}\nSolicitado por: {{actor}}\nEvidencias (pipeline): {{run_url}}',
  TypeOfChange: 'Standard',
  Status: 'Requested',
};

export const DEFAULT_CLOSE_FIELDS = {
  Status: '{{status}}',
  ImplementationNotes: 'Resultado: {{result}}.\n{{notes}}\nPipeline: {{run_url}}',
};

export function render(template: unknown, vars: Vars): unknown {
  if (typeof template === 'string')
    return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k: string) => {
      if (!(k in vars)) throw new Error(`variable de plantilla desconocida: {{${k}}}`);
      return vars[k]!;
    });
  if (Array.isArray(template)) return template.map((t) => render(t, vars));
  if (template && typeof template === 'object')
    return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, render(v, vars)]));
  return template;
}

export function parseTemplate(text: string, fallback: object): Record<string, unknown> {
  if (!text.trim()) return fallback as Record<string, unknown>;
  const t: unknown = JSON.parse(text);
  if (!t || typeof t !== 'object' || Array.isArray(t))
    throw new Error('la plantilla de campos debe ser un objeto JSON');
  return t as Record<string, unknown>;
}

export type Decision = 'approved' | 'rejected' | 'pending';

export function decide(status: string, approved: string[], rejected: string[]): Decision {
  const s = status.toLowerCase();
  if (approved.some((a) => a.toLowerCase() === s)) return 'approved';
  if (rejected.some((r) => r.toLowerCase() === s)) return 'rejected';
  return 'pending';
}

export interface IvantiClient {
  url: string;
  headers: Record<string, string>;
}

export const STATUS_FIELD = 'Status';

export function ivantiClient(base: string, businessObject: string, apiKey: string): IvantiClient {
  if (!/^[A-Za-z_]{2,40}$/.test(businessObject)) throw new Error('business-object inválido');
  return {
    url: `${base}/api/odata/businessobject/${businessObject}`,
    headers: { authorization: `rest_api_key=${apiKey}` },
  };
}

export const CHANGE_ID_RX = /^[A-Fa-f0-9]{32}$/;

export interface ChangeInfo {
  service: string;
  version: string;
  environment: string;
  description: string;
}

export function pipelineVars(info: ChangeInfo, run_url: string, extra: Vars = {}): Vars {
  return {
    ...info,
    repository: process.env.GITHUB_REPOSITORY ?? '',
    sha: process.env.GITHUB_SHA ?? '',
    actor: process.env.GITHUB_TRIGGERING_ACTOR ?? process.env.GITHUB_ACTOR ?? '',
    run_url,
    ...extra,
  };
}
