import { join } from 'node:path';

import type { Cleaned, Ecosystem } from './types.js';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export interface MavenOptions {
  url: string;
  releasesUrl?: string;
  snapshotsUrl?: string;
  mirror: boolean;
  username: string;
  password: string;
}

export function mavenSettings(o: MavenOptions): string {
  const server = (id: string) =>
    `    <server>\n      <id>${id}</id>\n      <username>${xml(o.username)}</username>\n      <password>${xml(o.password)}</password>\n    </server>`;
  const repo = (tag: string) =>
    `        <${tag}>\n          <id>platform</id>\n          <url>${xml(o.url)}</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>true</enabled></snapshots>\n        </${tag}>`;
  const props: string[] = [];
  if (o.releasesUrl)
    props.push(
      `        <altReleaseDeploymentRepository>platform-releases::${xml(o.releasesUrl)}</altReleaseDeploymentRepository>`,
    );
  if (o.snapshotsUrl)
    props.push(
      `        <altSnapshotDeploymentRepository>platform-snapshots::${xml(o.snapshotsUrl)}</altSnapshotDeploymentRepository>`,
    );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">',
    '  <servers>',
    server('platform'),
    ...(o.releasesUrl ? [server('platform-releases')] : []),
    ...(o.snapshotsUrl ? [server('platform-snapshots')] : []),
    '  </servers>',
    ...(o.mirror
      ? [
          '  <mirrors>',
          `    <mirror>\n      <id>platform</id>\n      <mirrorOf>*</mirrorOf>\n      <url>${xml(o.url)}</url>\n    </mirror>`,
          '  </mirrors>',
        ]
      : []),
    '  <profiles>',
    '    <profile>',
    '      <id>platform</id>',
    '      <repositories>',
    repo('repository'),
    '      </repositories>',
    '      <pluginRepositories>',
    repo('pluginRepository'),
    '      </pluginRepositories>',
    ...(props.length ? ['      <properties>', ...props, '      </properties>'] : []),
    '    </profile>',
    '  </profiles>',
    '  <activeProfiles>',
    '    <activeProfile>platform</activeProfile>',
    '  </activeProfiles>',
    '</settings>',
    '',
  ].join('\n');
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

export const maven: Ecosystem = {
  id: 'maven',
  detect: (p) => p.has('pom.xml') || p.has('android/pom.xml'),
  enforce(file, name) {
    if (MAVEN_SETTINGS_FILE.test(file)) return { remove: 'settings de Maven eliminado' };
    if (name === 'pom.xml') return { clean: cleanPom };
    if (file === '.mvn/maven.config' || file.endsWith('/.mvn/maven.config')) return { clean: cleanMavenConfig };
    return undefined;
  },
  configure(ctx) {
    const url = ctx.url('maven', ctx.repo('maven-repository'));
    const rel = ctx.input('maven-releases-repository');
    const snap = ctx.input('maven-snapshots-repository') || rel;
    const releasesUrl = rel ? ctx.url('maven', ctx.repo('maven-releases-repository')) : undefined;
    const snapshotsUrl = snap ? ctx.url('maven', ctx.repo('maven-snapshots-repository', snap)) : undefined;
    ctx.write(
      join(ctx.home, '.m2', 'settings.xml'),
      mavenSettings({
        url,
        releasesUrl,
        snapshotsUrl,
        mirror: ctx.enforce || ctx.flag('maven-mirror'),
        username: ctx.username,
        password: ctx.password,
      }),
    );
    return {
      url,
      where: `~/.m2/settings.xml${releasesUrl ? ' (deploy configurado)' : ''}`,
      output: ['maven-url', url],
    };
  },
};
