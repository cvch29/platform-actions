import type { Kind, Provider } from '../providers.js';

export interface Cleaned {
  text: string;
  removed: string[];
}

export type EnforceRule = { remove: string } | { clean: (text: string) => Cleaned };

export interface Probe {
  has(path: string): boolean;
  list(dir: string): string[];
}

export interface GithubPackages {
  owner: string;
  username: string;
  token: string;
}

export const githubMavenUrl = (owner: string) => `https://maven.pkg.github.com/${owner}/*`;
export const GITHUB_NPM_REGISTRY = 'https://npm.pkg.github.com/';

export interface Context {
  provider: Provider;
  github?: GithubPackages;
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
  id: string;
  detect(probe: Probe): boolean;
  enforce?(file: string, name: string): EnforceRule | undefined;
  configure(ctx: Context): Configured;
}

export function filterLines(text: string, rx: RegExp, label: (m: RegExpExecArray) => string): Cleaned {
  const removed: string[] = [];
  const kept = text.split(/\r?\n/).filter((l) => {
    const m = rx.exec(l);
    if (m) removed.push(label(m));
    return !m;
  });
  return { text: kept.join('\n'), removed: [...new Set(removed)] };
}
