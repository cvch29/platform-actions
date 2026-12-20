import { join } from 'node:path';

import type { Ecosystem, Probe } from './types.js';

export const SPM_CONFIG_FILE = /(^|\/)(\.swiftpm|xcshareddata\/swiftpm)\/configuration\/(registries|mirrors)\.json$/;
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

function usesSpm(p: Probe, dir: string): boolean {
  if (p.has(`${dir}Package.swift`)) return true;
  return p
    .list(dir || '.')
    .some(
      (n) =>
        (n.endsWith('.xcodeproj') && p.has(`${dir}${n}/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`)) ||
        (n.endsWith('.xcworkspace') && p.has(`${dir}${n}/xcshareddata/swiftpm/Package.resolved`)),
    );
}

export const spm: Ecosystem = {
  id: 'spm',
  detect: (p) => usesSpm(p, '') || usesSpm(p, 'ios/'),
  enforce(file) {
    if (SPM_CONFIG_FILE.test(file)) return { remove: 'configuración de registries / mirrors de SwiftPM eliminada' };
    return undefined;
  },
  configure(ctx) {
    const url = ctx.url('spm', ctx.repo('spm-repository'));
    const json = registriesJson(url);
    ctx.write(join(ctx.home, '.swiftpm', 'configuration', 'registries.json'), json);
    if (process.platform === 'darwin')
      ctx.write(join(ctx.home, 'Library', 'org.swift.swiftpm', 'configuration', 'registries.json'), json);
    ctx.netrc(url);
    ctx.exportVariable(SPM_ENV, url);
    return { url, where: 'registries.json de SwiftPM + ~/.netrc', output: ['spm-registry', url] };
  },
};
