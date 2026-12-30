import { describe, expect, it } from 'vitest';

import type { ServiceProfile } from '@platform-actions/lib/framework';

import { parseConfig } from '../src/config.js';
import {
  bootJar,
  defaultTestCommand,
  pickSimulator,
  quarkusJar,
  servicePlan,
  testEnv,
  type Fs,
} from '../src/stacks.js';

const fs = (files: Record<string, string[]>, exists: string[] = []): Fs => ({
  exists: (p) => exists.some((e) => p.endsWith(e)),
  list: (d) => Object.entries(files).find(([k]) => d.endsWith(k))?.[1] ?? [],
});

describe('servicePlan', () => {
  it('nodejs compila solo si no hay dist', () => {
    const cfg = parseConfig('', 'nodejs');
    expect(servicePlan('nodejs', cfg, '/r', fs({}))).toMatchObject({
      build: 'npm run build',
      start: 'node dist/server.js',
      portEnv: 'PORT',
    });
    expect(servicePlan('nodejs', cfg, '/r', fs({}, ['dist']))?.build).toBeUndefined();
  });

  it('java usa el jar ejecutable de target o empaqueta con el wrapper', () => {
    const cfg = parseConfig('', 'java');
    const withJar = servicePlan('java', cfg, '/r', fs({ target: ['app-plain.jar', 'app.jar'] }));
    expect(withJar).toMatchObject({
      start: "java -jar 'target/app.jar'",
      portEnv: 'SERVER_PORT',
      health: '/actuator/health/readiness',
    });
    expect(withJar?.build).toBeUndefined();
    expect(servicePlan('java', cfg, '/r', fs({}, ['mvnw']))?.build).toBe('./mvnw -B -ntp -q -DskipTests package');
  });

  it('golang compila siempre para la arquitectura local', () => {
    expect(servicePlan('golang', parseConfig('', 'golang'), '/r', fs({}))).toMatchObject({
      build: 'go build -o .e2e/bin/app ./cmd/server',
      start: '.e2e/bin/app',
    });
  });

  it('respeta lo definido en e2e.yaml', () => {
    const cfg = parseConfig('service: { build: make, start: ./run, health: /ok }', 'golang');
    expect(servicePlan('golang', cfg, '/r', fs({}))).toMatchObject({ build: 'make', start: './run', health: '/ok' });
  });

  const profile = (p: Partial<ServiceProfile>): ServiceProfile => ({
    framework: '',
    readinessPath: '',
    livenessPath: '',
    openapiPath: '',
    portEnv: '',
    openapiFile: '',
    config: '',
    warnings: [],
    ...p,
  });

  it('java quarkus usa quarkus-run.jar, su puerto y el health del perfil', () => {
    const cfg = parseConfig('', 'java');
    const p = profile({ framework: 'quarkus', readinessPath: '/bff/v1/health/ready', portEnv: 'QUARKUS_HTTP_PORT' });
    const plan = servicePlan(
      'java',
      cfg,
      '/r',
      fs({ target: ['app-1.0.jar'] }, ['target/quarkus-app/quarkus-run.jar']),
      p,
    );
    expect(plan).toMatchObject({
      start: "java -jar 'target/quarkus-app/quarkus-run.jar'",
      portEnv: 'QUARKUS_HTTP_PORT',
      health: '/bff/v1/health/ready',
      env: { QUARKUS_MANAGEMENT_ENABLED: 'false' },
      samePortEnvs: [],
    });
    expect(plan?.build).toBeUndefined();
  });

  it('java quarkus no toma el jar delgado y empaqueta si falta el ejecutable', () => {
    const p = profile({ framework: 'quarkus' });
    const plan = servicePlan('java', parseConfig('', 'java'), '/r', fs({ target: ['app-1.0.jar'] }), p);
    expect(plan).toMatchObject({
      build: 'mvn -B -ntp -q -DskipTests package',
      start: '',
      portEnv: 'QUARKUS_HTTP_PORT',
      health: '/q/health/ready',
    });
  });

  it('quarkusJar acepta el uber-jar -runner', () => {
    expect(quarkusJar('/r', fs({ target: ['app-1.0.jar', 'app-1.0-runner.jar'] }))).toBe('target/app-1.0-runner.jar');
  });

  it('java spring usa el health del perfil y lleva el actuator al mismo puerto', () => {
    const p = profile({ framework: 'spring', readinessPath: '/api/actuator/health/readiness', portEnv: 'SERVER_PORT' });
    const plan = servicePlan('java', parseConfig('', 'java'), '/r', fs({ target: ['app.jar'] }), p);
    expect(plan).toMatchObject({
      health: '/api/actuator/health/readiness',
      samePortEnvs: ['MANAGEMENT_SERVER_PORT'],
    });
  });

  it('service.health de e2e.yaml gana sobre el perfil', () => {
    const cfg = parseConfig('service: { health: /ok }', 'java');
    const p = profile({ framework: 'quarkus', readinessPath: '/q/health/ready', portEnv: 'QUARKUS_HTTP_PORT' });
    expect(servicePlan('java', cfg, '/r', fs({}), p)?.health).toBe('/ok');
  });

  it('mobile no levanta servicio', () => {
    expect(servicePlan('ios', parseConfig('', 'ios'), '/r', fs({}))).toBeUndefined();
  });

  it('bootJar ignora jars auxiliares', () => {
    expect(bootJar('/r', fs({ target: ['x-sources.jar', 'x-tests.jar'] }))).toBeUndefined();
  });
});

describe('defaultTestCommand', () => {
  it('android usa el wrapper si existe y filtra el paquete e2e', () => {
    expect(defaultTestCommand('android', '/r', { iosScheme: 'App' }, fs({}, ['gradlew']))).toBe(
      "./gradlew --no-daemon :app:testDebugUnitTest --tests '*.e2e.*' --rerun",
    );
    expect(defaultTestCommand('android', '/r', { iosScheme: 'App' }, fs({}))).toMatch(/^gradle /);
  });

  it('ios corre solo <scheme>Tests/E2ETests en el proyecto generado', () => {
    const cmd = defaultTestCommand('ios', '/r', { iosScheme: 'App' }, fs({ '/r': ['App.xcodeproj', 'project.yml'] }));
    expect(cmd).toContain("-project 'App.xcodeproj'");
    expect(cmd).toContain("-only-testing:'AppTests/E2ETests'");
    expect(cmd).toContain('-destination "$E2E_IOS_DESTINATION"');
  });

  it('react-native filtra por la carpeta e2e', () => {
    expect(defaultTestCommand('react-native', '/r', { iosScheme: 'App' }, fs({}))).toBe(
      'npx jest --ci --coverage=false e2e',
    );
  });

  it('backend no tiene comando por defecto', () => {
    expect(defaultTestCommand('java', '/r', { iosScheme: 'App' }, fs({}))).toBeUndefined();
  });
});

describe('testEnv y simulador', () => {
  it('ios replica las variables con TEST_RUNNER_', () => {
    expect(testEnv('ios', { A_URL: 'x' })).toEqual({ A_URL: 'x', TEST_RUNNER_A_URL: 'x' });
    expect(testEnv('android', { A_URL: 'x' })).toEqual({ A_URL: 'x' });
  });

  it('elige el iPhone del runtime más nuevo', () => {
    const json = JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-18-4': [{ udid: 'old', name: 'iPhone 16' }],
        'com.apple.CoreSimulator.SimRuntime.iOS-26-0': [
          { udid: 'ipad', name: 'iPad Pro' },
          { udid: 'new', name: 'iPhone 17' },
        ],
        'com.apple.CoreSimulator.SimRuntime.watchOS-11': [{ udid: 'w', name: 'Apple Watch' }],
      },
    });
    expect(pickSimulator(json)).toBe('platform=iOS Simulator,id=new');
    expect(pickSimulator(JSON.stringify({ devices: {} }))).toBeUndefined();
  });
});
