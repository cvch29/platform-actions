import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { parse } from 'yaml';

export const ENVIRONMENTS = ['dev', 'qa', 'prod'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export interface ApiConfig {
  name: string;
  displayName: string;
  description: string;
  path: string;
  spec: string;
  products: string[];
  subscriptionRequired: boolean;
  backends: Record<Environment, string>;
}

export interface Operation {
  method: string;
  path: string;
  operationId: string;
}

export interface ApiBundle {
  config: ApiConfig;
  specPath: string;
  specText: string;
  specFormat: 'openapi' | 'openapi+json';
  operations: Operation[];
  policy: { file: string; xml: string } | null;
  operationPolicies: { operation: Operation; file: string; xml: string }[];
}

const KEYS = ['name', 'displayName', 'description', 'path', 'spec', 'products', 'subscriptionRequired', 'backends'];
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const SECTIONS = ['inbound', 'backend', 'outbound', 'on-error'];
const NAME = /^[a-z][a-z0-9-]{1,78}[a-z0-9]$/;
const PATH = /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*){0,4}$/;
const PRODUCT = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,79}$/;
const HTTPS = /^https:\/\/[A-Za-z0-9.-]+(:\d{2,5})?(\/[A-Za-z0-9._~%/-]*)?$/;
const CLUSTER = /^http:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.svc\.cluster\.local(:\d{2,5})?(\/[A-Za-z0-9._~%/-]*)?$/;

function text(v: unknown, key: string, max: number, required = true): string {
  if (v === undefined || v === null || v === '') {
    if (required) throw new Error(`api.yml: falta ${key}`);
    return '';
  }
  if (typeof v !== 'string' || v.length > max || /[\r\n]/.test(v))
    throw new Error(`api.yml: ${key} debe ser texto de una línea (máx. ${max} caracteres)`);
  return v.trim();
}

export function parseConfig(raw: unknown): ApiConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('api.yml debe ser un objeto');
  const c = raw as Record<string, unknown>;
  const extra = Object.keys(c).filter((k) => !KEYS.includes(k));
  if (extra.length) throw new Error(`api.yml: claves no soportadas: ${extra.join(', ')} (válidas: ${KEYS.join(', ')})`);

  const name = text(c.name, 'name', 80);
  if (!NAME.test(name)) throw new Error('api.yml: name en kebab-case (3-80 caracteres, ej. orders-v1)');
  const path = text(c.path, 'path', 80);
  if (!PATH.test(path))
    throw new Error('api.yml: path en minúsculas, segmentos kebab-case separados por / (ej. orders o pagos/v1)');
  const spec = text(c.spec, 'spec', 200, false) || 'openapi.yml';
  if (!/^[A-Za-z0-9._/-]+\.(yml|json)$/.test(spec) || spec.split('/').includes('..'))
    throw new Error('api.yml: spec debe ser una ruta relativa a un .yml o .json');

  if (!Array.isArray(c.products) || c.products.length === 0)
    throw new Error('api.yml: products debe listar al menos un producto de APIM (los crea plataforma con Terraform)');
  const products = c.products.map((p) => {
    if (typeof p !== 'string' || !PRODUCT.test(p)) throw new Error(`api.yml: producto inválido: ${String(p)}`);
    return p;
  });

  const sub = c.subscriptionRequired ?? true;
  if (typeof sub !== 'boolean') throw new Error('api.yml: subscriptionRequired debe ser true|false');

  if (typeof c.backends !== 'object' || c.backends === null || Array.isArray(c.backends))
    throw new Error('api.yml: backends debe tener la URL de dev, qa y prod');
  const b = c.backends as Record<string, unknown>;
  const unknown = Object.keys(b).filter((k) => !(ENVIRONMENTS as readonly string[]).includes(k));
  if (unknown.length) throw new Error(`api.yml: backends solo admite dev, qa y prod (sobra: ${unknown.join(', ')})`);
  const backends = Object.fromEntries(
    ENVIRONMENTS.map((env) => {
      const url = b[env];
      if (typeof url !== 'string' || !(HTTPS.test(url) || CLUSTER.test(url)))
        throw new Error(`api.yml: backends.${env} debe ser https (http solo para un Service *.svc.cluster.local)`);
      return [env, url.replace(/\/+$/, '')];
    }),
  ) as Record<Environment, string>;

  return {
    name,
    displayName: text(c.displayName, 'displayName', 300),
    description: text(c.description, 'description', 1000, false),
    path,
    spec,
    products: [...new Set(products)],
    subscriptionRequired: sub,
    backends,
  };
}

export function operations(spec: unknown): Operation[] {
  if (typeof spec !== 'object' || spec === null) throw new Error('El contrato OpenAPI no es un objeto');
  const s = spec as Record<string, unknown>;
  if (typeof s.openapi !== 'string' || !/^3\.[01]\.\d+$/.test(s.openapi))
    throw new Error('El contrato debe ser OpenAPI 3.0 o 3.1 (campo openapi)');
  if (typeof s.paths !== 'object' || s.paths === null) throw new Error('El contrato no tiene paths');
  const ops: Operation[] = [];
  for (const [path, item] of Object.entries(s.paths as Record<string, unknown>)) {
    if (typeof item !== 'object' || item === null) continue;
    for (const [method, op] of Object.entries(item as Record<string, unknown>)) {
      if (!METHODS.includes(method) || typeof op !== 'object' || op === null) continue;
      const id = (op as Record<string, unknown>).operationId;
      if (typeof id !== 'string' || !id) throw new Error(`${method.toUpperCase()} ${path} no tiene operationId`);
      ops.push({ method: method.toUpperCase(), path, operationId: id });
    }
  }
  if (!ops.length) throw new Error('El contrato no declara operaciones');
  const dup = ops.map((o) => o.operationId).filter((id, i, all) => all.indexOf(id) !== i);
  if (dup.length) throw new Error(`operationId repetido: ${[...new Set(dup)].join(', ')}`);
  return ops;
}

export function checkPolicy(xml: string, file: string): string {
  const body = xml.replace(/<!--[\s\S]*?-->/g, '');
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<policies>[\s\S]*<\/policies>\s*$/.test(body))
    throw new Error(`${file}: la raíz debe ser <policies>`);
  const missing = SECTIONS.filter((s) => {
    const m = body.match(new RegExp(`<${s}>([\\s\\S]*?)</${s}>`));
    return !m || !/<base\s*\/>/.test(m[1] ?? '');
  });
  if (missing.length)
    throw new Error(
      `${file}: cada sección debe incluir <base /> para heredar las políticas de plataforma (falta en ${missing.join(', ')})`,
    );
  return xml;
}

export function loadBundle(dir: string): ApiBundle {
  const root = resolve(dir);
  if (existsSync(join(root, 'api.yaml')))
    throw new Error(`Renombra ${dir}/api.yaml a api.yml: plataforma solo acepta .yml`);
  const file = join(root, 'api.yml');
  if (!existsSync(file)) throw new Error(`No existe ${dir}/api.yml`);
  const config = parseConfig(parse(readFileSync(file, 'utf8')));

  const specPath = join(root, config.spec);
  if (!existsSync(specPath)) throw new Error(`No existe el contrato ${relative(process.cwd(), specPath)}`);
  const specText = readFileSync(specPath, 'utf8');
  const ops = operations(parse(specText));

  const policyFile = join(root, 'policy.xml');
  const policy = existsSync(policyFile)
    ? { file: policyFile, xml: checkPolicy(readFileSync(policyFile, 'utf8'), relative(process.cwd(), policyFile)) }
    : null;

  const opsDir = join(root, 'operations');
  const operationPolicies = existsSync(opsDir)
    ? readdirSync(opsDir)
        .filter((f) => !f.startsWith('.'))
        .sort()
        .map((f) => {
          const rel = relative(process.cwd(), join(opsDir, f));
          if (!f.endsWith('.xml')) throw new Error(`${rel}: en operations/ solo van políticas <operationId>.xml`);
          const operation = ops.find((o) => o.operationId === f.slice(0, -4));
          if (!operation)
            throw new Error(`${rel}: no hay una operación con operationId ${f.slice(0, -4)} en el contrato`);
          return { operation, file: rel, xml: checkPolicy(readFileSync(join(opsDir, f), 'utf8'), rel) };
        })
    : [];

  return {
    config,
    specPath,
    specText,
    specFormat: specPath.endsWith('.json') ? 'openapi+json' : 'openapi',
    operations: ops,
    policy,
    operationPolicies,
  };
}
