import { join } from 'node:path';

import { DETECT } from '@platform-actions/lib/dependency-config';

import type { Ecosystem } from './types.js';

export const SPM_ENV = 'PLATFORM_SPM_REGISTRY';

export function registriesJson(url: string): string {
  const host = new URL(url).host;
  return (
    JSON.stringify(
      {
        authentication: { [host]: { type: 'basic' } },
        registries: { '[default]': { supportsAvailability: false, url } },
        version: 1,
      },
      null,
      2,
    ) + '\n'
  );
}

export const spm: Ecosystem = {
  id: 'spm',
  detect: DETECT.spm,
  configure(ctx) {
    const url = ctx.url('spm', ctx.repository);
    const json = registriesJson(url);
    ctx.write(join(ctx.home, '.swiftpm', 'configuration', 'registries.json'), json);
    if (process.platform === 'darwin')
      ctx.write(join(ctx.home, 'Library', 'org.swift.swiftpm', 'configuration', 'registries.json'), json);
    ctx.netrc(url);
    ctx.exportVariable(SPM_ENV, url);
    return { url, where: 'registries.json de SwiftPM + ~/.netrc', output: ['spm-registry', url] };
  },
};
