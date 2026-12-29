import { join } from 'node:path';

import { isHttp } from '../providers.js';
import { githubMavenUrl, type Ecosystem } from './types.js';

export const GRADLE_USER = 'platformArtifactsUsername';
export const GRADLE_PASSWORD = 'platformArtifactsPassword';
export const GRADLE_GH_USER = 'platformGithubPackagesUsername';
export const GRADLE_GH_TOKEN = 'platformGithubPackagesToken';

export const GRADLE_HTTP: Record<string, string> = {
  'systemProp.org.gradle.internal.http.connectionTimeout': '120000',
  'systemProp.org.gradle.internal.http.socketTimeout': '120000',
  'systemProp.org.gradle.internal.repository.max.retries': '5',
  'systemProp.org.gradle.internal.repository.initial.backoff': '1000',
};

export function gradleInit(url: string, enforce: boolean, githubOwner = ''): string {
  const gh = githubOwner ? githubMavenUrl(githubOwner) : '';
  return `import org.gradle.api.artifacts.repositories.MavenArtifactRepository

def platformUrl = '${url}'
def githubUrl = '${gh}'
def platformCredentials = { MavenArtifactRepository repo, def providers ->
    repo.allowInsecureProtocol = ${isHttp(url)}
    repo.credentials {
        username = providers.gradleProperty('${GRADLE_USER}').orNull
        password = providers.gradleProperty('${GRADLE_PASSWORD}').orNull
    }
}
def platformArtifacts = { org.gradle.api.artifacts.dsl.RepositoryHandler repos, def providers ->
    repos.maven { repo ->
        repo.name = 'platformArtifacts'
        repo.url = platformUrl
        platformCredentials(repo, providers)
    }
    if (githubUrl) {
        repos.maven { repo ->
            repo.name = 'githubPackages'
            repo.url = githubUrl
            repo.credentials {
                username = providers.gradleProperty('${GRADLE_GH_USER}').orNull
                password = providers.gradleProperty('${GRADLE_GH_TOKEN}').orNull
            }
        }
    }
}
def platformEnforce = { org.gradle.api.artifacts.dsl.RepositoryHandler repos, def providers ->
${
  enforce
    ? `    repos.all { repo ->
        if (repo instanceof MavenArtifactRepository && repo.name != 'platformArtifacts' && repo.name != 'githubPackages' && repo.url?.toString() != platformUrl) {
            org.gradle.api.logging.Logging.getLogger('platform').warn("Repositorio \${repo.name} (\${repo.url}) redirigido al registro de artefactos de la plataforma")
            repo.url = platformUrl
            platformCredentials(repo, providers)
        }
    }`
    : ''
}
}

beforeSettings { settings ->
    platformArtifacts(settings.pluginManagement.repositories, settings.providers)
    platformArtifacts(settings.dependencyResolutionManagement.repositories, settings.providers)
    platformEnforce(settings.pluginManagement.repositories, settings.providers)
    platformEnforce(settings.dependencyResolutionManagement.repositories, settings.providers)
}

settingsEvaluated { settings ->
    def preferProject = settings.dependencyResolutionManagement.repositoriesMode.get().name() == 'PREFER_PROJECT'
    settings.gradle.allprojects { project ->
        if (preferProject) platformArtifacts(project.repositories, project.providers)
        platformEnforce(project.repositories, project.providers)
        platformEnforce(project.buildscript.repositories, project.providers)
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

const GRADLE_FILES = ['settings.gradle', 'settings.gradle.kts', 'build.gradle', 'build.gradle.kts'];

export const gradle: Ecosystem = {
  id: 'gradle',
  detect: (p) => ['', 'android/'].some((dir) => GRADLE_FILES.some((f) => p.has(dir + f))),
  configure(ctx) {
    const url = ctx.url('maven', ctx.repository);
    ctx.write(
      join(ctx.home, '.gradle', 'init.d', 'platform-artifact-registry.gradle'),
      gradleInit(url, ctx.enforce, ctx.github?.owner ?? ''),
    );
    const props = join(ctx.home, '.gradle', 'gradle.properties');
    ctx.write(
      props,
      mergeProperties(ctx.read(props), {
        ...GRADLE_HTTP,
        [GRADLE_USER]: ctx.username,
        [GRADLE_PASSWORD]: ctx.password,
        ...(ctx.github ? { [GRADLE_GH_USER]: ctx.github.username, [GRADLE_GH_TOKEN]: ctx.github.token } : {}),
      }),
    );
    const where = ctx.github
      ? `~/.gradle/init.d + gradle.properties · ${ctx.github.owner}: GitHub Packages directo`
      : '~/.gradle/init.d + gradle.properties';
    return { url, where, output: ['maven-url', url] };
  },
};
