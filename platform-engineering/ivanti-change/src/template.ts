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
