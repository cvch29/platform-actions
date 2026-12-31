import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export const ECOSYSTEM_IDS = ['maven', 'gradle', 'npm', 'pip', 'go', 'spm'] as const;
export type EcosystemId = (typeof ECOSYSTEM_IDS)[number];

export interface Probe {
  has(path: string): boolean;
  list(dir: string): string[];
}

export interface Cleaned {
  text: string;
  removed: string[];
}

export type RepoRule = { remove: string } | { clean: (text: string) => Cleaned };

export function filterLines(text: string, rx: RegExp, label: (m: RegExpExecArray) => string): Cleaned {
  const removed: string[] = [];
  const kept = text.split(/\r?\n/).filter((l) => {
    const m = rx.exec(l);
    if (m) removed.push(label(m));
    return !m;
  });
  return { text: kept.join('\n'), removed: [...new Set(removed)] };
}

const GRADLE_FILES = ['settings.gradle', 'settings.gradle.kts', 'build.gradle', 'build.gradle.kts'];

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

export const DETECT: Record<EcosystemId, (p: Probe) => boolean> = {
  maven: (p) => p.has('pom.xml') || p.has('android/pom.xml'),
  gradle: (p) => ['', 'android/'].some((dir) => GRADLE_FILES.some((f) => p.has(dir + f))),
  npm: (p) => p.has('package.json'),
  pip: (p) => ['requirements.txt', 'pyproject.toml', 'setup.py'].some((f) => p.has(f)),
  go: (p) => p.has('go.mod'),
  spm: (p) => usesSpm(p, '') || usesSpm(p, 'ios/'),
};

export const detectEcosystems = (p: Probe): EcosystemId[] => ECOSYSTEM_IDS.filter((id) => DETECT[id](p));

export const GITHUB_MAVEN_IDS_ENV = 'PLATFORM_GITHUB_MAVEN_REPO_IDS';
export const MAVEN_REPO_ID = /^[A-Za-z0-9_.-]{1,100}$/;

export function pomGithubRepoIds(pom: string): string[] {
  const ids = new Set<string>();
  for (const m of pom.matchAll(/<(repository|pluginRepository|snapshotRepository)>([\s\S]*?)<\/\1>/g)) {
    const body = m[2] ?? '';
    const id = /<id>\s*([^<]*?)\s*<\/id>/.exec(body)?.[1] ?? '';
    const url = /<url>\s*([^<]*?)\s*<\/url>/.exec(body)?.[1] ?? '';
    if (MAVEN_REPO_ID.test(id) && id !== 'github' && /^https:\/\/maven\.pkg\.github\.com\//i.test(url)) ids.add(id);
  }
  return [...ids];
}

const POM_BLOCKS =
  /[ \t]*<(repositories|pluginRepositories|distributionManagement)\b[^>]*?(\/>|>[\s\S]*?<\/\1\s*>)[ \t]*\r?\n?/g;
const POM_PROPS =
  /[ \t]*<(altDeploymentRepository|altReleaseDeploymentRepository|altSnapshotDeploymentRepository)>[\s\S]*?<\/\1\s*>[ \t]*\r?\n?/g;

export function cleanPom(xml: string): Cleaned {
  const removed: string[] = [];
  const text = xml
    .replace(POM_BLOCKS, (_m, tag: string) => {
      removed.push(`<${tag}>`);
      return '';
    })
    .replace(POM_PROPS, (_m, tag: string) => {
      removed.push(`<${tag}>`);
      return '';
    });
  return { text, removed: [...new Set(removed)] };
}

const MAVEN_FLAG_WITH_VALUE = new Set(['-s', '--settings', '-gs', '--global-settings']);
const MAVEN_FLAG_INLINE =
  /^(--settings=|--global-settings=|-DaltDeploymentRepository=|-DaltReleaseDeploymentRepository=|-DaltSnapshotDeploymentRepository=)/;

export function cleanMavenConfig(text: string): Cleaned {
  const removed: string[] = [];
  const lines = text.split(/\r?\n/).map((line) => {
    const tokens = line.split(/\s+/).filter(Boolean);
    const kept: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (MAVEN_FLAG_WITH_VALUE.has(t)) {
        removed.push(t);
        i++;
      } else if (MAVEN_FLAG_INLINE.test(t)) removed.push(t.split('=')[0]!);
      else kept.push(t);
    }
    return kept.join(' ');
  });
  return { text: lines.filter(Boolean).join('\n') + (lines.some(Boolean) ? '\n' : ''), removed: [...new Set(removed)] };
}

export const MAVEN_SETTINGS_FILE = /^settings\.xml$|(^|\/)\.mvn\/[^/]*settings[^/]*\.xml$|(^|\/)\.m2\//;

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

const PIP_LINE = /^\s*(-i|--index-url|--extra-index-url|--trusted-host|-f|--find-links)(\s|=|$)/;

export function cleanRequirements(text: string): Cleaned {
  return filterLines(text, PIP_LINE, (m) => m[1]!);
}

export const SPM_CONFIG_FILE = /(^|\/)(\.swiftpm|xcshareddata\/swiftpm)\/configuration\/(registries|mirrors)\.json$/;

export const REPO_RULES: Partial<Record<EcosystemId, (file: string, name: string) => RepoRule | undefined>> = {
  maven(file, name) {
    if (MAVEN_SETTINGS_FILE.test(file)) return { remove: 'settings de Maven eliminado' };
    if (name === 'pom.xml') return { clean: cleanPom };
    if (file === '.mvn/maven.config' || file.endsWith('/.mvn/maven.config')) return { clean: cleanMavenConfig };
    return undefined;
  },
  npm(_file, name) {
    if (name === '.npmrc') return { clean: cleanNpmrc };
    if (name === '.yarnrc') return { clean: cleanYarnrc };
    if (name === '.yarnrc.yml') return { clean: cleanYarnrcYml };
    return undefined;
  },
  pip(_file, name) {
    if (name === 'pip.conf' || name === 'pip.ini') return { remove: 'configuración de pip eliminada' };
    if (/^(requirements|constraints).*\.txt$/.test(name)) return { clean: cleanRequirements };
    return undefined;
  },
  spm(file) {
    if (SPM_CONFIG_FILE.test(file)) return { remove: 'configuración de registries / mirrors de SwiftPM eliminada' };
    return undefined;
  },
};

export function repoRule(ecosystems: readonly EcosystemId[], file: string): RepoRule | undefined {
  const name = file.split('/').pop()!;
  for (const id of ecosystems) {
    const rule = REPO_RULES[id]?.(file, name);
    if (rule) return rule;
  }
  return undefined;
}

export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'build',
  '.build',
  '.gradle',
  'vendor',
  '.venv',
  'venv',
  'Pods',
  'DerivedData',
  '.platform-config',
  '.platform-charts',
  '.platform-gitops-aks',
]);

const posix = (p: string) => p.split('\\').join('/');

export function walkRepo(root: string, dir = root, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walkRepo(root, full, out);
    } else if (e.isFile()) out.push(posix(relative(root, full)));
  }
  return out;
}

export const GRADLE_USER = 'platformArtifactsUsername';
export const GRADLE_PASSWORD = 'platformArtifactsPassword';
export const GITHUB_GRADLE_USER = 'platformGithubPackagesUsername';
export const GITHUB_GRADLE_TOKEN = 'platformGithubPackagesToken';
export const GRADLE_INIT = join('.gradle', 'init.d', 'platform-artifact-registry.gradle');
export const GITHUB_GRADLE_INIT = join('.gradle', 'init.d', 'platform-github-packages.gradle');

export const isPlatformMavenSettings = (text: string) =>
  /<id>platform<\/id>/.test(text) || /<id>platform-github<\/id>/.test(text);

export const isPlatformNpmrc = (text: string) =>
  /:_auth=/.test(text) || /:_password=/.test(text) || /\/\/npm\.pkg\.github\.com\/:_authToken=/.test(text);

export function stripPlatformProperties(text: string): string {
  const keys = new Set([GRADLE_USER, GRADLE_PASSWORD, GITHUB_GRADLE_USER, GITHUB_GRADLE_TOKEN]);
  const kept = text.split(/\r?\n/).filter((l) => l.trim() && !keys.has(l.split('=')[0]!.trim()));
  return kept.length ? kept.join('\n') + '\n' : '';
}
