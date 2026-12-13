import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, openSync, readFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export interface Background {
  name: string;
  log: string;
  child: ChildProcess;
  exited: boolean;
}

const running: Background[] = [];

export function startBackground(
  name: string,
  command: string,
  opts: { cwd: string; env: NodeJS.ProcessEnv; log: string },
): Background {
  const fd = openSync(opts.log, 'a');
  const child = spawn('bash', ['-c', `exec ${command}`], {
    cwd: opts.cwd,
    env: opts.env,
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  const bg: Background = { name, log: opts.log, child, exited: false };
  child.on('exit', () => {
    bg.exited = true;
  });
  running.push(bg);
  return bg;
}

export function runForeground(
  command: string,
  opts: { cwd: string; env: NodeJS.ProcessEnv; log: string },
): Promise<number> {
  return new Promise((resolve) => {
    const out = createWriteStream(opts.log, { flags: 'a' });
    const child = spawn('bash', ['-c', command], { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d: Buffer) => {
      process.stdout.write(d);
      out.write(d);
    });
    child.stderr.on('data', (d: Buffer) => {
      process.stderr.write(d);
      out.write(d);
    });
    child.on('close', (code) => out.end(() => resolve(code ?? 1)));
    child.on('error', () => out.end(() => resolve(127)));
  });
}

export function capture(command: string, cwd: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn('bash', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
    child.on('error', () => resolve({ code: 127, out }));
  });
}

export async function stopAll(): Promise<void> {
  for (const bg of running.reverse()) {
    if (bg.exited || bg.child.pid === undefined) continue;
    try {
      process.kill(-bg.child.pid, 'SIGTERM');
    } catch {
      continue;
    }
  }
  const deadline = Date.now() + 8000;
  while (running.some((b) => !b.exited) && Date.now() < deadline) await sleep(100);
  for (const bg of running) {
    if (!bg.exited && bg.child.pid !== undefined) {
      try {
        process.kill(-bg.child.pid, 'SIGKILL');
      } catch {
        continue;
      }
    }
  }
  running.length = 0;
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createConnection({ host: '127.0.0.1', port });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}

async function httpOk(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return r.status >= 200 && r.status < 300;
  } catch {
    return false;
  }
}

export async function waitReady(
  bg: Background,
  check: { port: number; path?: string },
  timeoutSeconds: number,
): Promise<void> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  const url = check.path ? `http://127.0.0.1:${check.port}${check.path}` : undefined;
  while (Date.now() < deadline) {
    if (bg.exited) throw new Error(`${bg.name} terminó antes de estar listo (ver ${bg.log})`);
    if (url ? await httpOk(url) : await portOpen(check.port)) return;
    await sleep(500);
  }
  throw new Error(`${bg.name} no estuvo listo en ${timeoutSeconds}s (${url ?? `puerto ${check.port}`})`);
}

export function tail(path: string, lines = 60): string {
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf8').split('\n').slice(-lines).join('\n');
}
