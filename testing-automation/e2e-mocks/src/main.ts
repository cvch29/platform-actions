import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serviceProfile, type FileReader, type ServiceProfile } from '@platform-actions/lib/framework';

import {
  BACKEND_STACKS,
  ConfigError,
  DEFAULT_CONFIGS,
  DEFAULT_CONTRACTS,
  parseConfig,
  pickExisting,
  STACKS,
  type Config,
  type Stack,
} from './config.js';
import { resolveContract } from './contracts.js';
import {
  capture,
  freePort,
  runForeground,
  startBackground,
  stopAll,
  tail,
  waitReady,
  type Background,
} from './processes.js';
import { readJUnitDir, renderReport, type Dependency, type Phase } from './report.js';
import { defaultTestCommand, pickSimulator, realFs, servicePlan, testEnv } from './stacks.js';

interface Options {
  stack: Stack;
  dir: string;
  config: string;
  iosScheme: string;
  token: string;
}

const ACTION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = join(ACTION_DIR, 'tools');
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const ci = process.env.GITHUB_ACTIONS === 'true';
const group = (t: string) => console.log(ci ? `::group::${t}` : `\n== ${t}`);
const endGroup = () => ci && console.log('::endgroup::');
const errorLine = (m: string) => console.log(ci ? `::error::${m}` : `ERROR: ${m}`);
let workDir = '';
const warnLine = (m: string) => console.log(ci ? `::warning::${m}` : `AVISO: ${m}`);

function options(argv: string[]): Options {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    const v = argv[i + 1];
    if (!k?.startsWith('--') || v === undefined) throw new ConfigError(`argumento inválido: ${k ?? ''}`);
    args.set(k.slice(2), v);
  }
  const pick = (k: string, env: string, def = '') => args.get(k) ?? process.env[env] ?? def;
  const stack = pick('stack', 'E2E_STACK');
  if (!(STACKS as readonly string[]).includes(stack)) throw new ConfigError(`--stack debe ser ${STACKS.join(' | ')}`);
  const iosScheme = pick('ios-scheme', 'E2E_IOS_SCHEME', 'App');
  if (!/^[A-Za-z0-9_-]+$/.test(iosScheme)) throw new ConfigError('ios-scheme inválido');
  return {
    stack: stack as Stack,
    dir: resolve(pick('dir', 'E2E_DIR', '.')),
    config: pick('config', 'E2E_CONFIG'),
    iosScheme,
    token: process.env.E2E_REPO_TOKEN || process.env.GITHUB_TOKEN || '',
  };
}

function repoReader(dir: string): FileReader {
  return {
    read: (path) => {
      try {
        return readFileSync(join(dir, path), 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}

function digest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

async function ensurePrism(work: string): Promise<string> {
  const dir = join(work, 'tools', 'prism');
  const bin = join(dir, 'node_modules', '.bin', 'prism');
  const lock = join(TOOLS, 'prism', 'package-lock.json');
  const stamp = join(dir, '.lock.sha256');
  if (existsSync(bin) && existsSync(stamp) && readFileSync(stamp, 'utf8') === digest(lock)) return bin;
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(TOOLS, 'prism', 'package.json'), join(dir, 'package.json'));
  copyFileSync(lock, join(dir, 'package-lock.json'));
  const code = await runForeground('npm ci --no-audit --no-fund --ignore-scripts --silent', {
    cwd: dir,
    env: process.env,
    log: join(work, 'logs', 'tools.log'),
  });
  if (code !== 0) throw new Error('no se pudo instalar Prism (ver .e2e/logs/tools.log)');
  writeFileSync(stamp, digest(lock));
  return bin;
}

async function ensureKarate(work: string): Promise<string> {
  const out = join(work, 'tools', 'karate.classpath');
  const pom = join(TOOLS, 'karate', 'pom.xml');
  const stamp = `${out}.sha256`;
  if (!(existsSync(out) && existsSync(stamp) && readFileSync(stamp, 'utf8') === digest(pom))) {
    mkdirSync(dirname(out), { recursive: true });
    const code = await runForeground(
      `mvn -B -ntp -q -f ${q(pom)} dependency:build-classpath -Dmdep.outputFile=${q(out)} -Dmdep.includeScope=runtime`,
      { cwd: work, env: process.env, log: join(work, 'logs', 'tools.log') },
    );
    if (code !== 0) throw new Error('no se pudo resolver Karate con Maven (ver .e2e/logs/tools.log)');
    writeFileSync(stamp, digest(pom));
  }
  return `${readFileSync(out, 'utf8').trim()}:${join(TOOLS, 'karate')}`;
}

async function ensureSchemathesis(work: string): Promise<string> {
  const venv = join(work, 'tools', 'venv');
  const bin = join(venv, 'bin', 'st');
  const req = join(TOOLS, 'schemathesis', 'requirements.txt');
  const stamp = join(venv, '.requirements.sha256');
  if (existsSync(bin) && existsSync(stamp) && readFileSync(stamp, 'utf8') === digest(req)) return bin;
  let python = '';
  for (const p of ['python3.13', 'python3.12', 'python3.11', 'python3']) {
    const r = await capture(`${p} -c 'import sys; print(sys.version_info >= (3, 11))' 2>/dev/null`, work);
    if (r.code === 0 && r.out.trim() === 'True') {
      python = p;
      break;
    }
  }
  if (!python) throw new Error('Schemathesis necesita Python 3.11 o superior');
  rmSync(venv, { recursive: true, force: true });
  const log = join(work, 'logs', 'tools.log');
  const code = await runForeground(
    `${python} -m venv ${q(venv)} && ${q(join(venv, 'bin', 'pip'))} install -q --disable-pip-version-check --require-hashes -r ${q(req)}`,
    { cwd: work, env: process.env, log },
  );
  if (code !== 0) throw new Error('no se pudo instalar Schemathesis (ver .e2e/logs/tools.log)');
  writeFileSync(stamp, digest(req));
  return bin;
}

async function startDependencies(
  cfg: Config,
  o: Options,
  work: string,
  karateCp: () => Promise<string>,
): Promise<{ env: Record<string, string>; prismLogs: string[]; list: Dependency[] }> {
  const env: Record<string, string> = {};
  const prismLogs: string[] = [];
  const list: Dependency[] = [];
  if (!cfg.dependencies.length) return { env, prismLogs, list };
  const prism = await ensurePrism(work);
  for (const dep of cfg.dependencies) {
    const contract = await resolveContract(dep, {
      dir: o.dir,
      work,
      token: o.token,
      ci,
      ...(process.env.GITHUB_API_URL ? { apiUrl: process.env.GITHUB_API_URL } : {}),
    });
    if (contract.warning) warnLine(contract.warning);
    const port = await freePort();
    const log = join(work, 'logs', `prism-${dep.name}.log`);
    let upstream = '';
    if (dep.mock) {
      const feature = resolve(o.dir, dep.mock);
      if (!existsSync(feature)) throw new Error(`${dep.name}: no existe el mock ${dep.mock}`);
      const mockPort = await freePort();
      const mock = startBackground(
        `mock ${dep.name}`,
        `java -Dfile.encoding=UTF-8 -cp ${q(await karateCp())} com.intuit.karate.Main -m ${q(feature)} -p ${mockPort}`,
        { cwd: o.dir, env: process.env, log: join(work, 'logs', `mock-${dep.name}.log`) },
      );
      await waitReady(mock, { port: mockPort }, 90);
      upstream = `http://127.0.0.1:${mockPort}`;
    }
    const cmd = upstream
      ? `${q(prism)} proxy ${q(contract.path)} ${q(upstream)} --host 127.0.0.1 --port ${port} --errors`
      : `${q(prism)} mock ${q(contract.path)} --host 127.0.0.1 --port ${port} --errors --dynamic --seed e2e`;
    const bg = startBackground(`prism ${dep.name}`, cmd, { cwd: o.dir, env: process.env, log });
    await waitReady(bg, { port }, 60);
    env[dep.env] = `http://127.0.0.1:${port}`;
    prismLogs.push(log);
    list.push({ name: dep.name, env: dep.env, url: env[dep.env] ?? '', origin: contract.origin, mock: dep.mock ?? '' });
    console.log(
      `${dep.name}: ${dep.env}=${env[dep.env]} · contrato ${contract.origin} · ${dep.mock ? `mock Karate ${dep.mock}` : 'respuestas del contrato'}`,
    );
  }
  return { env, prismLogs, list };
}

async function startService(
  cfg: Config,
  o: Options,
  work: string,
  depEnv: Record<string, string>,
  profile: ServiceProfile,
): Promise<{ url: string; bg: Background }> {
  console.log(
    profile.framework
      ? `perfil: ${profile.framework} · health ${profile.readinessPath} · puerto ${profile.portEnv}${profile.config ? ` · ${profile.config}` : ''}`
      : `perfil: framework no reconocido para ${o.stack}, se usan los valores por defecto`,
  );
  for (const w of profile.warnings) warnLine(w);
  let plan = servicePlan(o.stack, cfg, o.dir, realFs, profile);
  if (!plan) throw new Error(`el stack ${o.stack} no levanta servicio`);
  if (plan.build) {
    group(`Build: ${plan.build}`);
    const code = await runForeground(plan.build, {
      cwd: o.dir,
      env: process.env,
      log: join(work, 'logs', 'build.log'),
    });
    endGroup();
    if (code !== 0) throw new Error(`falló el build (${plan.build})`);
    plan =
      servicePlan(o.stack, { ...cfg, service: { ...cfg.service, build: undefined } }, o.dir, realFs, profile) ?? plan;
  }
  if (!plan.start) throw new Error('no se encontró el artefacto a ejecutar: definir service.start en e2e.yml');
  const port = await freePort();
  const ports = Object.fromEntries([plan.portEnv, ...plan.samePortEnvs].map((k) => [k, String(port)]));
  const env = { ...process.env, ...plan.env, ...depEnv, ...cfg.service.env, ...ports };
  const bg = startBackground('servicio', plan.start, { cwd: o.dir, env, log: join(work, 'logs', 'service.log') });
  await waitReady(bg, { port, path: plan.health }, cfg.service.timeoutSeconds);
  const url = `http://127.0.0.1:${port}`;
  console.log(`servicio: ${plan.start} · ${url}${plan.health}`);
  return { url, bg };
}

async function phase(
  phases: Phase[],
  name: string,
  command: string,
  o: Options,
  work: string,
  env: NodeJS.ProcessEnv,
  shown = command,
) {
  group(name);
  console.log(`$ ${shown}`);
  const code = await runForeground(command, { cwd: o.dir, env, log: join(work, 'logs', `${name}.log`) });
  endGroup();
  phases.push({ name, ok: code === 0, detail: code === 0 ? 'ok' : `código de salida ${code}` });
}

function contractCheck(prismLogs: string[]): Phase & { violations: string[] } {
  const bad = prismLogs.flatMap((log) =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((l) => l.includes('✖') || /VIOLATIONS|Violation/.test(l))
      .map((l) => `${log.split('/').pop()}: ${l.trim()}`),
  );
  for (const b of bad.slice(0, 20)) console.log(b);
  return {
    name: 'contratos',
    violations: bad,
    ok: bad.length === 0,
    detail: bad.length
      ? `${bad.length} llamadas o respuestas fuera de contrato`
      : 'todas las llamadas cumplen el contrato',
  };
}

function summary(
  o: Options,
  phases: Phase[],
  work: string,
  extra: Omit<Parameters<typeof renderReport>[0], 'stack' | 'phases' | 'fuzz' | 'karate' | 'testsLog'>,
) {
  const md = renderReport({
    stack: o.stack,
    phases,
    fuzz: readJUnitDir(join(work, 'reports', 'fuzz')),
    karate: readJUnitDir(join(work, 'reports', 'karate')),
    testsLog: tail(join(work, 'logs', 'pruebas.log'), 40),
    ...extra,
  });
  console.log(`\n${md}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  if (phases.some((p) => !p.ok)) console.log(`Logs en ${join(work, 'logs')} y reportes en ${join(work, 'reports')}`);
}

async function main(): Promise<number> {
  const o = options(process.argv.slice(2));
  const configRel = o.config || pickExisting(DEFAULT_CONFIGS, (p) => existsSync(resolve(o.dir, p)));
  if (!configRel) throw new ConfigError(`no existe ${DEFAULT_CONFIGS.join(' ni ')}`);
  const configPath = resolve(o.dir, configRel);
  if (!existsSync(configPath)) throw new ConfigError(`no existe ${configRel}`);
  const cfg = parseConfig(readFileSync(configPath, 'utf8'), o.stack);
  const work = join(o.dir, '.e2e');
  workDir = work;
  for (const d of ['logs', 'reports', 'contracts', 'bin']) {
    rmSync(join(work, d), { recursive: true, force: true });
    mkdirSync(join(work, d), { recursive: true });
  }

  let cp: Promise<string> | undefined;
  const karateCp = () => (cp ??= ensureKarate(work));
  const backend = BACKEND_STACKS.includes(o.stack);
  const phases: Phase[] = [];

  group('Dependencias simuladas');
  const deps = await startDependencies(cfg, o, work, karateCp);
  endGroup();

  let baseUrl = '';
  let service: { url: string; framework: string; readiness: string; warnings: string[] } | undefined;
  if (backend) {
    group('Servicio');
    const profile = serviceProfile(o.stack, repoReader(o.dir));
    baseUrl = (await startService(cfg, o, work, deps.env, profile)).url;
    service = {
      url: baseUrl,
      framework: profile.framework ?? '',
      readiness: profile.readinessPath ?? '',
      warnings: profile.warnings,
    };
    endGroup();
  }

  if (cfg.fuzz.enabled) {
    const contractRel =
      cfg.fuzz.contract === DEFAULT_CONTRACTS[0]
        ? (pickExisting(DEFAULT_CONTRACTS, (p) => existsSync(resolve(o.dir, p))) ?? cfg.fuzz.contract)
        : cfg.fuzz.contract;
    const contract = resolve(o.dir, contractRel);
    if (!existsSync(contract)) {
      phases.push({ name: 'fuzz', ok: false, detail: `no existe ${contractRel}` });
    } else {
      const st = await ensureSchemathesis(work);
      const toml = join(work, 'schemathesis.toml');
      const expected = ['2xx', '401', '403', '404', '5xx', ...cfg.fuzz.acceptedStatuses.map(String)];
      writeFileSync(
        toml,
        `[checks.positive_data_acceptance]\nexpected-statuses = [${expected.map((e) => `"${e}"`).join(', ')}]\n`,
      );
      const args = [
        q(st),
        `--config-file ${q(toml)}`,
        'run',
        q(contract),
        `--url ${q(baseUrl)}`,
        '--checks all',
        cfg.fuzz.excludeChecks.length ? `--exclude-checks ${q(cfg.fuzz.excludeChecks.join(','))}` : '',
        '--generation-with-security-parameters false',
        ...cfg.fuzz.excludePaths.map((p) => `--exclude-path-regex ${q(p)}`),
        ...Object.entries(cfg.fuzz.headers).map(([k, v]) => `-H ${q(`${k}: ${v}`)}`),
        `--mode ${cfg.fuzz.mode}`,
        `--max-examples ${cfg.fuzz.maxExamples}`,
        `--seed ${cfg.fuzz.seed}`,
        '--request-timeout 10',
        '--generation-database none',
        '--no-color',
        `--report junit --report-dir ${q(join(work, 'reports', 'fuzz'))}`,
      ].filter(Boolean);
      await phase(phases, 'fuzz', args.join(' '), o, work, {
        ...process.env,
        HYPOTHESIS_STORAGE_DIRECTORY: join(work, 'hypothesis'),
      });
    }
  }

  const karateDir =
    cfg.tests.karate ?? (backend && existsSync(join(o.dir, 'e2e', 'features')) ? 'e2e/features' : undefined);
  if (karateDir) {
    const abs = resolve(o.dir, karateDir);
    if (!existsSync(abs)) {
      phases.push({ name: 'karate', ok: false, detail: `no existe ${karateDir}` });
    } else {
      const configDir = existsSync(join(abs, 'karate-config.js')) ? abs : join(TOOLS, 'karate');
      const props = Object.entries(deps.env).map(([k, v]) => `-D${q(`e2e.${k}`)}=${q(v)}`);
      const cmd = [
        'java -Dfile.encoding=UTF-8',
        `-DbaseUrl=${q(baseUrl)}`,
        ...props,
        `-cp ${q(await karateCp())}`,
        'com.intuit.karate.Main',
        "-t '~@ignore'",
        '-e e2e',
        `-g ${q(configDir)}`,
        `-o ${q(join(work, 'reports', 'karate'))}`,
        '-f junit:xml',
        q(abs),
      ].join(' ');
      const cpValue = await karateCp();
      await phase(phases, 'karate', cmd, o, work, process.env, cmd.replace(q(cpValue), '<karate>'));
    }
  }

  const command = cfg.tests.command ?? defaultTestCommand(o.stack, o.dir, { iosScheme: o.iosScheme });
  if (command) {
    const extra: Record<string, string> = { ...deps.env, ...(baseUrl ? { E2E_BASE_URL: baseUrl } : {}) };
    if (o.stack === 'ios' && !process.env.E2E_IOS_DESTINATION) {
      const sims = await capture('xcrun simctl list devices available -j', o.dir);
      const dest = sims.code === 0 ? pickSimulator(sims.out) : undefined;
      if (!dest) throw new Error('no hay simuladores iPhone disponibles');
      extra.E2E_IOS_DESTINATION = dest;
    }
    await phase(phases, 'pruebas', command, o, work, { ...process.env, ...testEnv(o.stack, extra) });
  }

  let violations: string[] = [];
  if (deps.prismLogs.length) {
    const check = contractCheck(deps.prismLogs);
    violations = check.violations;
    phases.push({ name: check.name, ok: check.ok, detail: check.detail });
  }
  if (!phases.length)
    throw new ConfigError('no hay nada que probar: agregar dependencies, fuzz, tests.karate o tests.command');
  summary(o, phases, work, { dependencies: deps.list, violations, ...(service ? { service } : {}) });
  return phases.every((p) => p.ok) ? 0 : 1;
}

function dumpLogs(work: string) {
  if (!work) return;
  for (const f of ['service.log', 'build.log', 'tools.log']) {
    const t = tail(join(work, 'logs', f));
    if (t.trim()) {
      group(f);
      console.log(t);
      endGroup();
    }
  }
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void stopAll().then(() => process.exit(130));
  });
}

main()
  .then(async (code) => {
    if (code !== 0) dumpLogs(workDir);
    await stopAll();
    process.exit(code);
  })
  .catch(async (e: unknown) => {
    errorLine(e instanceof Error ? e.message : String(e));
    if (!(e instanceof ConfigError)) dumpLogs(workDir);
    await stopAll();
    process.exit(1);
  });
