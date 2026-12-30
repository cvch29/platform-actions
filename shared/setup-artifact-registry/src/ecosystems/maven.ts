import { join } from 'node:path';

import { DETECT } from '@platform-actions/lib/dependency-config';

import type { Ecosystem } from './types.js';

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export interface MavenOptions {
  url: string;
  username: string;
  password: string;
}

export function mavenSettings(o: MavenOptions): string {
  const repo = (tag: string) =>
    `        <${tag}>\n          <id>platform</id>\n          <url>${xml(o.url)}</url>\n          <releases><enabled>true</enabled></releases>\n          <snapshots><enabled>true</enabled></snapshots>\n        </${tag}>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">',
    '  <servers>',
    `    <server>\n      <id>platform</id>\n      <username>${xml(o.username)}</username>\n      <password>${xml(o.password)}</password>\n    </server>`,
    '  </servers>',
    '  <mirrors>',
    `    <mirror>\n      <id>platform</id>\n      <mirrorOf>*</mirrorOf>\n      <url>${xml(o.url)}</url>\n    </mirror>`,
    '  </mirrors>',
    '  <profiles>',
    '    <profile>',
    '      <id>platform</id>',
    '      <repositories>',
    repo('repository'),
    '      </repositories>',
    '      <pluginRepositories>',
    repo('pluginRepository'),
    '      </pluginRepositories>',
    '    </profile>',
    '  </profiles>',
    '  <activeProfiles>',
    '    <activeProfile>platform</activeProfile>',
    '  </activeProfiles>',
    '</settings>',
    '',
  ].join('\n');
}

export const maven: Ecosystem = {
  id: 'maven',
  detect: DETECT.maven,
  configure(ctx) {
    const url = ctx.url('maven', ctx.repository);
    ctx.write(
      join(ctx.home, '.m2', 'settings.xml'),
      mavenSettings({ url, username: ctx.username, password: ctx.password }),
    );
    return { url, where: '~/.m2/settings.xml', output: ['maven-url', url] };
  },
};
