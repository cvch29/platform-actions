import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { certificates, daysLeft, level, parseDates, profileInfo } from '../src/expiry.js';

const NOW = new Date('2026-12-01T00:00:00Z');

describe('credentials-expiry', () => {
  it('level / daysLeft', () => {
    expect(level(new Date('2026-11-30T00:00:00Z'), NOW, 30)).toBe('expired');
    expect(level(new Date('2026-12-20T00:00:00Z'), NOW, 30)).toBe('warning');
    expect(level(new Date('2027-03-01T00:00:00Z'), NOW, 30)).toBe('ok');
    expect(level(null, NOW, 30)).toBe('ok');
    expect(daysLeft(new Date('2026-12-11T00:00:00Z'), NOW)).toBe(10);
  });

  it('parseDates', () => {
    const d = parseDates('# comentario\nApple Push = 2027-01-15\n\nAzure SP=2026-12-31 # SP de AKS');
    expect(d.map((i) => i.name)).toEqual(['Apple Push', 'Azure SP']);
    expect(() => parseDates('sin fecha')).toThrow('nombre=YYYY-MM-DD');
  });

  it('profileInfo', () => {
    const plist = `<?xml version="1.0"?><plist><dict><key>Name</key><string>App Store</string>
      <key>TeamIdentifier</key><array><string>ABCDE12345</string></array>
      <key>ExpirationDate</key><date>2027-05-01T10:00:00Z</date></dict></plist>`;
    const info = profileInfo(Buffer.concat([Buffer.from([0x30, 0x82, 0x01]), Buffer.from(plist), Buffer.from([0, 1])]));
    expect(info).toEqual({ name: 'App Store', team: 'ABCDE12345', expires: new Date('2027-05-01T10:00:00Z') });
    expect(profileInfo(Buffer.from('nada'))).toBeNull();
  });

  it('certificates (PEM generado con openssl)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cert-'));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '10',
        '-subj',
        '/CN=demo',
        '-keyout',
        join(dir, 'k.pem'),
        '-out',
        join(dir, 'c.pem'),
      ],
      { stdio: 'ignore' },
    );
    const [c] = certificates(readFileSync(join(dir, 'c.pem')));
    expect(c!.subject).toContain('CN=demo');
    expect(daysLeft(c!.expires, new Date())).toBeGreaterThanOrEqual(9);
  });
});
