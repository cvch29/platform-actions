import { join } from 'node:path';

import { DETECT } from '@platform-actions/lib/dependency-config';

import type { Provider } from '../providers.js';
import type { Ecosystem } from './types.js';

export function npmrc(provider: Provider, registry: string, username: string, password: string): string {
  const u = new URL(registry);
  const path = `//${u.host}${u.pathname}`;
  const lines = [`registry=${registry}`];
  if (provider === 'azure-artifacts') {
    const pass = Buffer.from(password).toString('base64');
    for (const p of [path, path.replace(/registry\/$/, '')])
      lines.push(`${p}:username=${username}`, `${p}:_password=${pass}`, `${p}:email=npm@localhost`);
  } else {
    lines.push(`${path}:_auth=${Buffer.from(`${username}:${password}`).toString('base64')}`, 'always-auth=true');
  }
  return lines.join('\n') + '\n';
}

export const npm: Ecosystem = {
  id: 'npm',
  detect: DETECT.npm,
  configure(ctx) {
    const url = ctx.url('npm', ctx.repository);
    ctx.write(join(ctx.home, '.npmrc'), npmrc(ctx.provider, url, ctx.username, ctx.password));
    return { url, where: '~/.npmrc', output: ['npm-registry', url] };
  },
};
