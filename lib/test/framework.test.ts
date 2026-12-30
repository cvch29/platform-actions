import { describe, expect, it } from 'vitest';

import { detectFramework, flattenYaml, joinPath, parseProperties, serviceProfile } from '../src/framework.js';

const repo = (files: Record<string, string>) => ({ read: (p: string) => files[p] });

const SPRING_POM = '<parent><artifactId>spring-boot-starter-parent</artifactId></parent>';
const QUARKUS_POM = '<dependency><groupId>io.quarkus</groupId><artifactId>quarkus-rest</artifactId></dependency>';
const MIBANCO_QUARKUS_POM =
  '<parent><groupId>pe.com.mibanco</groupId><artifactId>mibanco-quarkus-parent</artifactId></parent>';
const PROPS = 'src/main/resources/application.properties';
const YML = 'src/main/resources/application.yml';

describe('detectFramework', () => {
  it('java: Quarkus por io.quarkus o por un parent corporativo con quarkus en el artifactId', () => {
    expect(detectFramework('java', repo({ 'pom.xml': QUARKUS_POM }))).toBe('quarkus');
    expect(detectFramework('java', repo({ 'pom.xml': MIBANCO_QUARKUS_POM }))).toBe('quarkus');
    expect(detectFramework('java', repo({ 'build.gradle.kts': 'id("io.quarkus")' }))).toBe('quarkus');
  });

  it('java: Spring Boot por el starter o el plugin', () => {
    expect(detectFramework('java', repo({ 'pom.xml': SPRING_POM }))).toBe('spring');
    expect(detectFramework('java', repo({ 'build.gradle': "id 'org.springframework.boot'" }))).toBe('spring');
  });

  it('java sin framework conocido, node, go y stacks sin perfil', () => {
    expect(detectFramework('java', repo({ 'pom.xml': '<project/>' }))).toBe('');
    expect(detectFramework('nodejs', repo({ 'package.json': '{}' }))).toBe('node');
    expect(detectFramework('golang', repo({ 'go.mod': 'module x' }))).toBe('go');
    expect(detectFramework('python', repo({ 'requirements.txt': '' }))).toBe('');
  });
});

describe('helpers', () => {
  it('joinPath normaliza barras', () => {
    expect(joinPath('/', 'q', '/health/')).toBe('/q/health');
    expect(joinPath('', '')).toBe('/');
  });

  it('parseProperties ignora comentarios y propiedades de perfil', () => {
    expect(parseProperties('# x\na.b=1\n%dev.a.b=2\nc.d : /x\n')).toEqual({ 'a.b': '1', 'c.d': '/x' });
  });

  it('flattenYaml aplana claves anidadas del primer documento', () => {
    expect(flattenYaml('server:\n  servlet:\n    context-path: /api\n---\nserver:\n  port: 1\n')).toEqual({
      'server.servlet.context-path': '/api',
    });
  });
});

describe('serviceProfile', () => {
  it('Spring Boot por defecto', () => {
    expect(serviceProfile('java', repo({ 'pom.xml': SPRING_POM, 'api/openapi.yaml': 'openapi: 3' }))).toMatchObject({
      framework: 'spring',
      readinessPath: '/actuator/health/readiness',
      livenessPath: '/actuator/health/liveness',
      openapiPath: '/v3/api-docs',
      portEnv: 'SERVER_PORT',
      openapiFile: 'api/openapi.yaml',
    });
  });

  it('Spring Boot con context-path, base-path y springdoc en application.yml', () => {
    const p = serviceProfile(
      'java',
      repo({
        'pom.xml': SPRING_POM,
        [YML]:
          'server:\n  servlet:\n    context-path: /products\nmanagement:\n  endpoints:\n    web:\n      base-path: /manage\nspringdoc:\n  api-docs:\n    path: /docs\n',
      }),
    );
    expect(p).toMatchObject({
      readinessPath: '/products/manage/health/readiness',
      openapiPath: '/products/docs',
      config: YML,
    });
  });

  it('Spring Boot avisa si el actuator va en otro puerto o una ruta usa una variable', () => {
    const p = serviceProfile(
      'java',
      repo({ 'pom.xml': SPRING_POM, [PROPS]: 'management.server.port=9090\nserver.servlet.context-path=${CTX}\n' }),
    );
    expect(p.readinessPath).toBe('/actuator/health/readiness');
    expect(p.warnings).toHaveLength(2);
  });

  it('Quarkus avisa si el health va en la interfaz de management', () => {
    const p = serviceProfile('java', repo({ 'pom.xml': QUARKUS_POM, [PROPS]: 'quarkus.management.enabled=true\n' }));
    expect(p.readinessPath).toBe('/q/health/ready');
    expect(p.warnings).toEqual([expect.stringMatching(/quarkus\.management\.enabled/)]);
  });

  it('Quarkus por defecto', () => {
    expect(serviceProfile('java', repo({ 'pom.xml': QUARKUS_POM }))).toMatchObject({
      framework: 'quarkus',
      readinessPath: '/q/health/ready',
      livenessPath: '/q/health/live',
      openapiPath: '/q/openapi',
      portEnv: 'QUARKUS_HTTP_PORT',
      openapiFile: '',
    });
  });

  it('Quarkus con health absoluto (ms-bff-gestion-desembolsos-tbd)', () => {
    const p = serviceProfile(
      'java',
      repo({
        'pom.xml': MIBANCO_QUARKUS_POM,
        [PROPS]: '# HealthCheck\nquarkus.smallrye-health.root-path=/bff-app-gestion_desembolsos/v1/health\n',
      }),
    );
    expect(p).toMatchObject({
      readinessPath: '/bff-app-gestion_desembolsos/v1/health/ready',
      livenessPath: '/bff-app-gestion_desembolsos/v1/health/live',
      openapiPath: '/q/openapi',
      config: PROPS,
    });
  });

  it('Quarkus con root-path y rutas relativas', () => {
    const p = serviceProfile(
      'java',
      repo({
        'pom.xml': QUARKUS_POM,
        [PROPS]:
          'quarkus.http.root-path=/app\nquarkus.http.non-application-root-path=ops\nquarkus.smallrye-openapi.path=/spec\n',
      }),
    );
    expect(p).toMatchObject({ readinessPath: '/app/ops/health/ready', openapiPath: '/spec' });
  });

  it('Node.js y Go usan la convención de plataforma', () => {
    for (const [stack, file] of [
      ['nodejs', 'package.json'],
      ['golang', 'go.mod'],
    ] as const) {
      expect(serviceProfile(stack, repo({ [file]: 'x', 'api/openapi.yml': 'openapi: 3' }))).toMatchObject({
        readinessPath: '/health/readiness',
        livenessPath: '/health/liveness',
        openapiPath: '',
        portEnv: 'PORT',
        openapiFile: 'api/openapi.yml',
      });
    }
  });

  it('sin framework conocido devuelve rutas vacías', () => {
    expect(serviceProfile('python', repo({}))).toMatchObject({ framework: '', readinessPath: '', portEnv: '' });
  });
});
