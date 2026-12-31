export interface GithubPackages {
  owner: string;
  username: string;
  token: string;
  mirrorIds?: string[];
}

export const ECOSYSTEM_IDS = ['maven', 'gradle', 'npm'] as const;
export type EcosystemId = (typeof ECOSYSTEM_IDS)[number];

export const githubMavenUrl = (owner: string) => `https://maven.pkg.github.com/${owner}/*`;
export const GITHUB_NPM_REGISTRY = 'https://npm.pkg.github.com/';
export const GRADLE_GH_USER = 'platformGithubPackagesUsername';
export const GRADLE_GH_TOKEN = 'platformGithubPackagesToken';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const server = (gh: GithubPackages) =>
  `    <server>\n      <id>github</id>\n      <username>${xml(gh.username)}</username>\n      <password>${xml(gh.token)}</password>\n    </server>`;
const mirrorIds = (gh: GithubPackages) => [...new Set(gh.mirrorIds ?? [])].filter((id) => id !== 'github');
const mirror = (gh: GithubPackages) =>
  `    <mirror>\n      <id>github</id>\n      <mirrorOf>${xml(mirrorIds(gh).join(','))}</mirrorOf>\n      <url>${xml(githubMavenUrl(gh.owner))}</url>\n    </mirror>`;
const repository = (gh: GithubPackages, tag = 'repository') =>
  `        <${tag}>\n          <id>github</id>\n          <url>${xml(githubMavenUrl(gh.owner))}</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>true</enabled></snapshots>\n        </${tag}>`;
const central = (tag: string) =>
  `        <${tag}>\n          <id>central</id>\n          <url>https://repo.maven.apache.org/maven2</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>false</enabled></snapshots>\n        </${tag}>`;

export function githubMavenSettings(gh: GithubPackages): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">',
    '  <servers>',
    server(gh),
    '  </servers>',
    ...(mirrorIds(gh).length ? ['  <mirrors>', mirror(gh), '  </mirrors>'] : []),
    '  <profiles>',
    '    <profile>',
    '      <id>platform-github</id>',
    '      <repositories>',
    central('repository'),
    repository(gh),
    '      </repositories>',
    '      <pluginRepositories>',
    central('pluginRepository'),
    repository(gh, 'pluginRepository'),
    '      </pluginRepositories>',
    '    </profile>',
    '  </profiles>',
    '  <activeProfiles>',
    '    <activeProfile>platform-github</activeProfile>',
    '  </activeProfiles>',
    '</settings>',
    '',
  ].join('\n');
}

export const isRegistrySettings = (text: string) =>
  /<profile>\s*<id>platform<\/id>/.test(text) && text.includes('</servers>') && text.includes('</repositories>');

export function mergeMavenSettings(current: string, gh: GithubPackages): { text: string; merged: boolean } {
  if (!isRegistrySettings(current)) return { text: githubMavenSettings(gh), merged: false };
  const ids = mirrorIds(gh);
  let text = current
    .replace(/\n[ \t]*<server>\s*<id>github<\/id>[\s\S]*?<\/server>/g, '')
    .replace(/\n[ \t]*<mirror>\s*<id>github<\/id>[\s\S]*?<\/mirror>/g, '')
    .replace(/\n[ \t]*<repository>\s*<id>github<\/id>[\s\S]*?<\/repository>/g, '')
    .replace(/\n[ \t]*<pluginRepository>\s*<id>github<\/id>[\s\S]*?<\/pluginRepository>/g, '');
  text = text.replace(/\n([ \t]*)<\/servers>/, (_m, ind: string) => `\n${server(gh)}\n${ind}</servers>`);
  text = text.replace(/\n([ \t]*)<\/repositories>/, (_m, ind: string) => `\n${repository(gh)}\n${ind}</repositories>`);
  text = /<\/pluginRepositories>/.test(text)
    ? text.replace(
        /\n([ \t]*)<\/pluginRepositories>/,
        (_m, ind: string) => `\n${repository(gh, 'pluginRepository')}\n${ind}</pluginRepositories>`,
      )
    : text.replace(
        /<\/repositories>/,
        `</repositories>\n      <pluginRepositories>\n${repository(gh, 'pluginRepository')}\n      </pluginRepositories>`,
      );
  text = text.replace(/<mirrorOf>([^<]*)<\/mirrorOf>/g, (_m, of: string) => {
    const parts = of.split(',').map((x) => x.trim());
    const add = ['github', ...ids].map((id) => `!${id}`).filter((x) => !parts.includes(x));
    return `<mirrorOf>${[...parts, ...add].join(',')}</mirrorOf>`;
  });
  if (ids.length)
    text = /<\/mirrors>/.test(text)
      ? text.replace(/\n([ \t]*)<\/mirrors>/, (_m, ind: string) => `\n${mirror(gh)}\n${ind}</mirrors>`)
      : text.replace(/<\/servers>/, `</servers>\n  <mirrors>\n${mirror(gh)}\n  </mirrors>`);
  return { text, merged: true };
}

export function githubGradleInit(owner: string): string {
  return `def githubUrl = '${githubMavenUrl(owner)}'
def githubPackages = { org.gradle.api.artifacts.dsl.RepositoryHandler repos, def providers ->
    repos.maven { repo ->
        repo.name = 'githubPackages'
        repo.url = githubUrl
        repo.credentials {
            username = providers.gradleProperty('${GRADLE_GH_USER}').orNull
            password = providers.gradleProperty('${GRADLE_GH_TOKEN}').orNull
        }
    }
}

beforeSettings { settings ->
    githubPackages(settings.pluginManagement.repositories, settings.providers)
    githubPackages(settings.dependencyResolutionManagement.repositories, settings.providers)
}

settingsEvaluated { settings ->
    if (settings.dependencyResolutionManagement.repositoriesMode.get().name() == 'PREFER_PROJECT') {
        settings.gradle.allprojects { project -> githubPackages(project.repositories, project.providers) }
    }
}
`;
}

export function mergeProperties(current: string, values: Record<string, string>): string {
  const keys = new Set(Object.keys(values));
  const kept = current.split(/\r?\n/).filter((l) => {
    const k = l.split('=')[0]?.trim();
    return l.trim() && !(k && keys.has(k));
  });
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
  return [...kept, ...Object.entries(values).map(([k, v]) => `${k}=${esc(v)}`)].join('\n') + '\n';
}

export function mergeNpmrc(current: string, gh: GithubPackages): string {
  const scope = `@${gh.owner}:registry=`;
  const kept = current
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith(scope) && !l.trim().startsWith('//npm.pkg.github.com/:'));
  return [...kept, `${scope}${GITHUB_NPM_REGISTRY}`, `//npm.pkg.github.com/:_authToken=${gh.token}`].join('\n') + '\n';
}

const GRADLE_FILES = ['settings.gradle', 'settings.gradle.kts', 'build.gradle', 'build.gradle.kts'];

export function detect(has: (path: string) => boolean): EcosystemId[] {
  const found: EcosystemId[] = [];
  if (has('pom.xml') || has('android/pom.xml')) found.push('maven');
  if (['', 'android/'].some((d) => GRADLE_FILES.some((f) => has(d + f)))) found.push('gradle');
  if (has('package.json')) found.push('npm');
  return found;
}
