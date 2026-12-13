import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Config, Stack } from './config.js';

export interface ServicePlan {
  build?: string;
  start: string;
  portEnv: string;
  health: string;
}

export interface Fs {
  exists(path: string): boolean;
  list(dir: string): string[];
}

export const realFs: Fs = {
  exists: existsSync,
  list: (dir) => (existsSync(dir) ? readdirSync(dir) : []),
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function bootJar(dir: string, fs: Fs = realFs): string | undefined {
  const jars = fs
    .list(join(dir, 'target'))
    .filter((f) => f.endsWith('.jar') && !/-(plain|sources|javadoc|tests)\.jar$/.test(f))
    .sort();
  return jars.length ? `target/${jars[0]}` : undefined;
}

export function servicePlan(stack: Stack, cfg: Config, dir: string, fs: Fs = realFs): ServicePlan | undefined {
  const s = cfg.service;
  switch (stack) {
    case 'nodejs':
      return {
        ...(s.build ? { build: s.build } : fs.exists(join(dir, 'dist')) ? {} : { build: 'npm run build' }),
        start: s.start ?? 'node dist/server.js',
        portEnv: 'PORT',
        health: s.health ?? '/health/readiness',
      };
    case 'java': {
      const mvn = fs.exists(join(dir, 'mvnw')) ? './mvnw' : 'mvn';
      const jar = bootJar(dir, fs);
      return {
        ...(s.build ? { build: s.build } : jar ? {} : { build: `${mvn} -B -ntp -q -DskipTests package` }),
        start: s.start ?? (jar ? `java -jar ${q(jar)}` : ''),
        portEnv: 'SERVER_PORT',
        health: s.health ?? '/actuator/health/readiness',
      };
    }
    case 'golang':
      return {
        build: s.build ?? 'go build -o .e2e/bin/app ./cmd/server',
        start: s.start ?? '.e2e/bin/app',
        portEnv: 'PORT',
        health: s.health ?? '/health/readiness',
      };
    default:
      return undefined;
  }
}

export function defaultTestCommand(
  stack: Stack,
  dir: string,
  opts: { iosScheme: string; iosDestination?: string },
  fs: Fs = realFs,
): string | undefined {
  switch (stack) {
    case 'android': {
      const gradle = fs.exists(join(dir, 'gradlew')) ? './gradlew' : 'gradle';
      return `${gradle} --no-daemon :app:testDebugUnitTest --tests '*.e2e.*' --rerun`;
    }
    case 'ios': {
      const entries = fs.list(dir);
      const ws = entries.find((e) => e.endsWith('.xcworkspace'));
      const proj = entries.find((e) => e.endsWith('.xcodeproj'));
      const target = ws ? `-workspace ${q(ws)}` : proj ? `-project ${q(proj)}` : '';
      const dest = opts.iosDestination ? q(opts.iosDestination) : '"$E2E_IOS_DESTINATION"';
      return [
        `xcodebuild test ${target}`.trim(),
        `-scheme ${q(opts.iosScheme)}`,
        `-destination ${dest}`,
        `-only-testing:${q(`${opts.iosScheme}Tests/E2ETests`)}`,
        '-resultBundlePath .e2e/reports/E2E.xcresult',
        'CODE_SIGNING_ALLOWED=NO',
      ].join(' ');
    }
    case 'react-native':
      return 'npx jest --ci --coverage=false e2e';
    default:
      return undefined;
  }
}

export function testEnv(stack: Stack, env: Record<string, string>): Record<string, string> {
  if (stack !== 'ios') return env;
  return { ...env, ...Object.fromEntries(Object.entries(env).map(([k, v]) => [`TEST_RUNNER_${k}`, v])) };
}

export function pickSimulator(json: string): string | undefined {
  const devices = (
    JSON.parse(json) as { devices: Record<string, { udid: string; name: string; isAvailable?: boolean }[]> }
  ).devices;
  const runtimes = Object.keys(devices)
    .filter((k) => k.includes('iOS'))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const r of runtimes) {
    const d = devices[r]?.find((x) => x.name.startsWith('iPhone') && x.isAvailable !== false);
    if (d) return `platform=iOS Simulator,id=${d.udid}`;
  }
  return undefined;
}
