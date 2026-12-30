import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { cleanHome, cleanRepo } from '../src/clean.js';

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'clean-dependency-config-'));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

describe('cleanHome', () => {
  it('borra solo lo que dejó la plataforma', () => {
    const home = tree({
      '.m2/settings.xml': '<settings><profile><id>platform</id></profile></settings>',
      '.gradle/init.d/platform-artifact-registry.gradle': '',
      '.gradle/init.d/otro.gradle': '',
      '.gradle/gradle.properties': 'org.gradle.jvmargs=-Xmx2g\nplatformArtifactsPassword=p\n',
      '.npmrc': 'save-exact=true\n',
    });
    expect(cleanHome(home)).toEqual([
      '~/.m2/settings.xml',
      '~/.gradle/init.d/platform-artifact-registry.gradle',
      '~/.gradle/gradle.properties',
    ]);
    expect(existsSync(join(home, '.m2/settings.xml'))).toBe(false);
    expect(existsSync(join(home, '.gradle/init.d/otro.gradle'))).toBe(true);
    expect(readFileSync(join(home, '.gradle/gradle.properties'), 'utf8')).toBe('org.gradle.jvmargs=-Xmx2g\n');
    expect(readFileSync(join(home, '.npmrc'), 'utf8')).toBe('save-exact=true\n');
    expect(cleanHome(home)).toEqual([]);
  });
});

describe('cleanRepo', () => {
  it('limpia los archivos de los ecosistemas pedidos y salta node_modules y target', () => {
    const wd = tree({
      'pom.xml':
        '<project>\n  <!-- DEVOPS -->\n  <repositories>\n    <repository><id>gh</id></repository>\n  </repositories>\n</project>\n',
      '.mvn/settings.xml': '<settings/>',
      'web/.npmrc': 'registry=https://r\nfund=false\n',
      'node_modules/x/.npmrc': 'registry=https://r\n',
      'target/pom.xml': '<project><repositories/></project>',
      'requirements.txt': '--index-url https://x\nrequests\n',
    });
    const rows = cleanRepo(wd, ['maven', 'npm']);
    expect(rows.map((r) => r.file).sort()).toEqual(['.mvn/settings.xml', 'pom.xml', 'web/.npmrc']);
    expect(readFileSync(join(wd, 'pom.xml'), 'utf8')).not.toContain('<repositories>');
    expect(existsSync(join(wd, '.mvn/settings.xml'))).toBe(false);
    expect(readFileSync(join(wd, 'web/.npmrc'), 'utf8')).toBe('fund=false\n');
    expect(readFileSync(join(wd, 'node_modules/x/.npmrc'), 'utf8')).toBe('registry=https://r\n');
    expect(readFileSync(join(wd, 'requirements.txt'), 'utf8')).toContain('--index-url');
    expect(cleanRepo(wd, ['maven', 'npm'])).toEqual([]);
  });
});
