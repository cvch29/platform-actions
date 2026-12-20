import { join } from 'node:path';

import type { Provider } from '../providers.js';
import { filterLines, type Cleaned, type Ecosystem } from './types.js';

const SCOPE_RX = /^@[a-z0-9][a-z0-9._-]*$/;

export function checkScope(scope: string): string {
  if (scope && !SCOPE_RX.test(scope)) throw new Error(`npm-scope inválido: ${scope} (ej. @miorg)`);
  return scope;
}

export function npmrc(provider: Provider, registry: string, scope: string, username: string, password: string): string {
  const u = new URL(registry);
  const path = `//${u.host}${u.pathname}`;
  const lines = [scope ? `${scope}:registry=${registry}` : `registry=${registry}`];
  if (provider === 'azure-artifacts') {
    const pass = Buffer.from(password).toString('base64');
    for (const p of [path, path.replace(/registry\/$/, '')])
      lines.push(`${p}:username=${username}`, `${p}:_password=${pass}`, `${p}:email=npm@localhost`);
  } else {
    lines.push(`${path}:_auth=${Buffer.from(`${username}:${password}`).toString('base64')}`, 'always-auth=true');
  }
  return lines.join('\n') + '\n';
}

const NPMRC_KEY =
  /^\s*(registry|@[^:\s]+:registry|always-auth|_auth|_authToken|_password|username|email|\/\/[^=]*)\s*=/;

export function cleanNpmrc(text: string): Cleaned {
  return filterLines(text, NPMRC_KEY, (m) => (m[1]!.startsWith('//') ? '//<host>:<auth>' : m[1]!));
}

const YARNRC_KEY = /^\s*"?(registry|@[^:\s"]+:registry)"?\s/;

export function cleanYarnrc(text: string): Cleaned {
  return filterLines(text, YARNRC_KEY, (m) => m[1]!);
}

const YARN_YML_KEYS = new Set([
  'npmRegistryServer',
  'npmAuthToken',
  'npmAuthIdent',
  'npmAlwaysAuth',
  'npmScopes',
  'npmRegistries',
]);

export function cleanYarnrcYml(text: string): Cleaned {
  const removed: string[] = [];
  const out: string[] = [];
  let skipping = false;
  for (const l of text.split(/\r?\n/)) {
    const top = /^([A-Za-z][A-Za-z0-9]*)\s*:/.exec(l);
    if (top) {
      skipping = YARN_YML_KEYS.has(top[1]!);
      if (skipping) {
        removed.push(top[1]!);
        continue;
      }
    } else if (skipping && (/^\s+\S/.test(l) || !l.trim())) {
      if (l.trim()) continue;
      skipping = false;
    }
    out.push(l);
  }
  return { text: out.join('\n'), removed: [...new Set(removed)] };
}

export const npm: Ecosystem = {
  id: 'npm',
  detect: (p) => p.has('package.json'),
  enforce(_file, name) {
    if (name === '.npmrc') return { clean: cleanNpmrc };
    if (name === '.yarnrc') return { clean: cleanYarnrc };
    if (name === '.yarnrc.yml') return { clean: cleanYarnrcYml };
    return undefined;
  },
  configure(ctx) {
    const scope = checkScope(ctx.input('npm-scope'));
    const url = ctx.url('npm', ctx.repo('npm-repository'));
    ctx.write(join(ctx.home, '.npmrc'), npmrc(ctx.provider, url, scope, ctx.username, ctx.password));
    return { url, where: `~/.npmrc${scope ? ` (${scope})` : ''}`, output: ['npm-registry', url] };
  },
};
