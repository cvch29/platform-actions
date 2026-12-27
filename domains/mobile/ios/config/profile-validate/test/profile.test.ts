import { describe, expect, it } from 'vitest';

import { bundleMatches, parsePlist, profileInfo } from '../src/profile.js';

const xml = (extra: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>AppIDName</key><string>Banca Movil</string>
  <key>ApplicationIdentifierPrefix</key><array><string>ABCDE12345</string></array>
  <key>CreationDate</key><date>2026-01-10T10:00:00Z</date>
  <key>DeveloperCertificates</key><array><data>
    AQID
    BA==
  </data></array>
  <key>Entitlements</key>
  <dict>
    <key>application-identifier</key><string>ABCDE12345.com.example.banca</string>
    <key>get-task-allow</key><false/>
  </dict>
  <key>ExpirationDate</key><date>2027-01-10T10:00:00Z</date>
  <key>Name</key><string>Banca AppStore</string>
  <key>TeamIdentifier</key><array><string>ABCDE12345</string></array>
  <key>TeamName</key><string>Example SA</string>
  <key>TimeToLive</key><integer>365</integer>
  <key>UUID</key><string>11111111-2222-3333-4444-555555555555</string>
  ${extra}
</dict>
</plist>`;

describe('profileInfo', () => {
  it('lee un perfil App Store', () => {
    const p = profileInfo(parsePlist(xml('')));
    expect(p.uuid).toBe('11111111-2222-3333-4444-555555555555');
    expect(p.name).toBe('Banca AppStore');
    expect(p.teamId).toBe('ABCDE12345');
    expect(p.bundleId).toBe('com.example.banca');
    expect(p.type).toBe('app-store');
    expect(p.expires.toISOString()).toBe('2027-01-10T10:00:00.000Z');
    expect(p.certificates[0]?.toString('hex')).toBe('01020304');
  });
  it('detecta ad-hoc y enterprise', () => {
    expect(profileInfo(parsePlist(xml('<key>ProvisionedDevices</key><array><string>x</string></array>'))).type).toBe(
      'ad-hoc',
    );
    expect(profileInfo(parsePlist(xml('<key>ProvisionsAllDevices</key><true/>'))).type).toBe('enterprise');
  });
  it('falla con un plist mal formado', () => {
    expect(() => parsePlist('<plist><dict><key>a</key></dict></plist>')).toThrow();
  });
});

describe('bundleMatches', () => {
  it('soporta comodines', () => {
    expect(bundleMatches('com.example.banca', 'com.example.banca')).toBe(true);
    expect(bundleMatches('com.example.*', 'com.example.banca')).toBe(true);
    expect(bundleMatches('*', 'cualquiera')).toBe(true);
    expect(bundleMatches('com.example.otra', 'com.example.banca')).toBe(false);
  });
});
