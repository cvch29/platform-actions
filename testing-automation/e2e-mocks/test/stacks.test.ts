import { describe, expect, it } from 'vitest';

import { parseConfig } from '../src/config.js';
import { bootJar, defaultTestCommand, pickSimulator, servicePlan, testEnv, type Fs } from '../src/stacks.js';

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
