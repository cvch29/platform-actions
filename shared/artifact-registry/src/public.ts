import { join } from 'node:path';

import { GRADLE_GH_TOKEN, GRADLE_GH_USER, GRADLE_PASSWORD, GRADLE_USER, mergeProperties } from './ecosystems/gradle.js';
import { GITHUB_NPM_REGISTRY, githubMavenUrl, type GithubPackages } from './ecosystems/types.js';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export const GRADLE_INIT = join('.gradle', 'init.d', 'platform-artifact-registry.gradle');

export function githubMavenSettings(gh: GithubPackages): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">',
    '  <servers>',
    `    <server>\n      <id>github</id>\n      <username>${xml(gh.username)}</username>\n      <password>${xml(gh.token)}</password>\n    </server>`,
    '  </servers>',
    '  <profiles>',
    '    <profile>',
    '      <id>platform-github</id>',
    '      <repositories>',
    `        <repository>\n          <id>central</id>\n          <url>https://repo.maven.apache.org/maven2</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>false</enabled></snapshots>\n        </repository>`,
    `        <repository>\n          <id>github</id>\n          <url>${xml(githubMavenUrl(gh.owner))}</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>false</enabled></snapshots>\n        </repository>`,
    '      </repositories>',
    '    </profile>',
    '  </profiles>',
    '  <activeProfiles>',
    '    <activeProfile>platform-github</activeProfile>',
    '  </activeProfiles>',
    '</settings>',
    '',
  ].join('\n');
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
    githubPackages(settings.dependencyResolutionManagement.repositories, settings.providers)
}

settingsEvaluated { settings ->
    if (settings.dependencyResolutionManagement.repositoriesMode.get().name() == 'PREFER_PROJECT') {
        settings.gradle.allprojects { project -> githubPackages(project.repositories, project.providers) }
    }
}
`;
}

export const githubNpmrc = (gh: GithubPackages) =>
  `@${gh.owner}:registry=${GITHUB_NPM_REGISTRY}\n//npm.pkg.github.com/:_authToken=${gh.token}\n`;

export const isPlatformMavenSettings = (text: string) =>
  /<id>platform<\/id>/.test(text) || /<id>platform-github<\/id>/.test(text);

export const isPlatformNpmrc = (text: string) =>
  /:_auth=/.test(text) || /:_password=/.test(text) || /\/\/npm\.pkg\.github\.com\/:_authToken=/.test(text);

export function stripPlatformProperties(text: string): string {
  const keys = new Set([GRADLE_USER, GRADLE_PASSWORD, GRADLE_GH_USER, GRADLE_GH_TOKEN]);
  const kept = text.split(/\r?\n/).filter((l) => l.trim() && !keys.has(l.split('=')[0]!.trim()));
  return kept.length ? kept.join('\n') + '\n' : '';
}

export function githubGradleProperties(current: string, gh: GithubPackages): string {
  return mergeProperties(stripPlatformProperties(current), {
    [GRADLE_GH_USER]: gh.username,
    [GRADLE_GH_TOKEN]: gh.token,
  });
}
