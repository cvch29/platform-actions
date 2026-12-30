import { parse } from 'yaml';

export const FRAMEWORK_IDS = ['spring', 'quarkus', 'node', 'go'] as const;
export type FrameworkId = (typeof FRAMEWORK_IDS)[number];

export interface ServiceProfile {
  framework: FrameworkId | '';
  readinessPath: string;
  livenessPath: string;
  openapiPath: string;
  portEnv: string;
  openapiFile: string;
  config: string;
  warnings: string[];
}

export interface FileReader {
  read(path: string): string | undefined;
}

export const OPENAPI_FILES = ['api/openapi.yaml', 'api/openapi.yml', 'api/openapi.json'];
const APP_CONFIGS = [
  'src/main/resources/application.properties',
  'src/main/resources/application.yaml',
  'src/main/resources/application.yml',
];

const CONVENTION = {
  readinessPath: '/health/readiness',
  livenessPath: '/health/liveness',
  openapiPath: '',
  portEnv: 'PORT',
};

export function detectFramework(stack: string, files: FileReader): FrameworkId | '' {
  switch (stack) {
    case 'java': {
      const build = ['pom.xml', 'build.gradle', 'build.gradle.kts'].map((f) => files.read(f) ?? '').join('\n');
      if (/io\.quarkus|quarkus\.platform|<artifactId>[^<]*quarkus[^<]*<\/artifactId>|quarkus-bom/i.test(build))
        return 'quarkus';
      if (/spring-boot|org\.springframework\.boot/.test(build)) return 'spring';
      return '';
    }
    case 'nodejs':
      return files.read('package.json') !== undefined ? 'node' : '';
    case 'golang':
      return files.read('go.mod') !== undefined ? 'go' : '';
    default:
      return '';
  }
}

export function parseProperties(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const m = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    if (m && !m[1]!.startsWith('%')) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

export function flattenYaml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let docs: unknown;
  try {
    docs = parse(text.split(/^---\s*$/m)[0] ?? '');
  } catch {
    return out;
  }
  const walk = (node: unknown, prefix: string) => {
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) walk(v, prefix ? `${prefix}.${k}` : k);
    } else if (prefix && (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean')) {
      out[prefix] = String(node);
    }
  };
  walk(docs, '');
  return out;
}

export function joinPath(...parts: string[]): string {
  const joined = parts
    .map((p) => p.trim().replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

const isPlaceholder = (v: string) => /\$\{/.test(v);

function quarkusPath(value: string, base: string): string {
  return value.startsWith('/') ? joinPath(value) : joinPath(base, value);
}

function readConfig(files: FileReader): { props: Record<string, string>; file: string } {
  for (const f of APP_CONFIGS) {
    const text = files.read(f);
    if (text === undefined) continue;
    return { props: f.endsWith('.properties') ? parseProperties(text) : flattenYaml(text), file: f };
  }
  return { props: {}, file: '' };
}

export function serviceProfile(stack: string, files: FileReader): ServiceProfile {
  const framework = detectFramework(stack, files);
  const openapiFile = OPENAPI_FILES.find((f) => files.read(f) !== undefined) ?? '';
  const warnings: string[] = [];
  const base = { framework, openapiFile, config: '', warnings };

  if (framework === 'node' || framework === 'go') return { ...base, ...CONVENTION };
  if (framework === '') return { ...base, readinessPath: '', livenessPath: '', openapiPath: '', portEnv: '' };

  const { props, file } = readConfig(files);
  base.config = file;
  const get = (key: string, def: string) => {
    const v = props[key];
    if (v === undefined || v === '') return def;
    if (isPlaceholder(v)) {
      warnings.push(`${key}=${v} usa una variable: se asume ${def}`);
      return def;
    }
    return v;
  };

  if (framework === 'quarkus') {
    if (props['quarkus.management.enabled'] === 'true') {
      warnings.push(
        'quarkus.management.enabled=true separa el health en otro puerto (9000 por defecto): los probes y el health no van por el puerto del servicio',
      );
    }
    const root = joinPath(get('quarkus.http.root-path', '/'));
    const nonApp = quarkusPath(get('quarkus.http.non-application-root-path', 'q'), root);
    const health = quarkusPath(get('quarkus.smallrye-health.root-path', 'health'), nonApp);
    const readiness = get('quarkus.smallrye-health.readiness-path', 'ready');
    const liveness = get('quarkus.smallrye-health.liveness-path', 'live');
    return {
      ...base,
      readinessPath: quarkusPath(readiness, health),
      livenessPath: quarkusPath(liveness, health),
      openapiPath: quarkusPath(get('quarkus.smallrye-openapi.path', 'openapi'), nonApp),
      portEnv: 'QUARKUS_HTTP_PORT',
    };
  }

  const context = get('server.servlet.context-path', '');
  if (props['management.server.port'] && props['management.server.port'] !== props['server.port']) {
    warnings.push(
      'management.server.port separa el actuator en otro puerto: los probes y el health no van por el puerto del servicio',
    );
  }
  const actuator = joinPath(context, get('management.endpoints.web.base-path', '/actuator'));
  const health = joinPath(actuator, get('management.endpoints.web.path-mapping.health', 'health'));
  return {
    ...base,
    readinessPath: joinPath(health, 'readiness'),
    livenessPath: joinPath(health, 'liveness'),
    openapiPath: joinPath(context, get('springdoc.api-docs.path', '/v3/api-docs')),
    portEnv: 'SERVER_PORT',
  };
}
