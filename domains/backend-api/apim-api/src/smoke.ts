import type { Operation } from './config.js';

export interface Probe {
  operationId: string;
  url: string;
}

export interface Verdict {
  ok: boolean;
  retry: boolean;
  detail: string;
}

export function probes(gateway: string, ops: Operation[], max = 5): Probe[] {
  const base = gateway.replace(/\/+$/, '');
  return ops
    .filter((o) => o.method === 'GET' && !o.path.includes('{'))
    .slice(0, max)
    .map((o) => ({ operationId: o.operationId, url: `${base}/${o.path.replace(/^\/+/, '')}` }));
}

export function judge(status: number, subscriptionRequired: boolean): Verdict {
  if (status === 404)
    return {
      ok: false,
      retry: true,
      detail: '404: el gateway no tiene la ruta (revisión no publicada o path distinto)',
    };
  if (status >= 500) return { ok: false, retry: true, detail: `${status}: error del gateway o del backend` };
  if (subscriptionRequired && status !== 401)
    return {
      ok: false,
      retry: false,
      detail: `${status}: sin credenciales se esperaba 401 (la API exige suscripción)`,
    };
  if (status === 401 || status === 403)
    return { ok: true, retry: false, detail: `${status}: ruta activa, exige credenciales` };
  return { ok: true, retry: false, detail: `${status}: ruta activa` };
}
