import type { EcosystemId, Probe } from '@platform-actions/lib/dependency-config';

import type { Kind, Provider } from '../providers.js';

export interface Context {
  provider: Provider;
  username: string;
  password: string;
  home: string;
  enforce: boolean;
  repository: string;
  url(kind: Kind, repo: string): string;
  write(path: string, content: string): void;
  read(path: string): string;
  netrc(url: string): void;
  exportVariable(name: string, value: string): void;
}

export interface Configured {
  url: string;
  where: string;
  output?: [string, string];
}

export interface Ecosystem {
  id: EcosystemId;
  detect(probe: Probe): boolean;
  configure(ctx: Context): Configured;
}
