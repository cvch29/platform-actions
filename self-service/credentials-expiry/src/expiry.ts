import { X509Certificate } from 'node:crypto';

export type Level = 'expired' | 'warning' | 'ok';

export interface Item {
  kind: string;
  name: string;
  expires: Date | null;
  detail?: string;
}

const DAY = 86_400_000;

export function daysLeft(expires: Date, now: Date): number {
  return Math.floor((expires.getTime() - now.getTime()) / DAY);
}

export function level(expires: Date | null, now: Date, warnDays: number): Level {
  if (!expires) return 'ok';
  const d = daysLeft(expires, now);
  return d < 0 ? 'expired' : d <= warnDays ? 'warning' : 'ok';
}

export function parseDates(text: string): Item[] {
  const out: Item[] = [];
  for (const raw of text.split('\n')) {
    const l = raw.replace(/#.*/, '').trim();
    if (!l) continue;
    const m = /^(.{1,100}?)\s*=\s*(\d{4}-\d{2}-\d{2})$/.exec(l);
    if (!m || Number.isNaN(Date.parse(`${m[2]}T00:00:00Z`)))
      throw new Error(`línea de fecha inválida: "${l}" (formato nombre=YYYY-MM-DD)`);
    out.push({ kind: 'manual', name: m[1]!, expires: new Date(`${m[2]}T00:00:00Z`) });
  }
  return out;
}

export function profileInfo(data: Buffer): { name: string; expires: Date; team: string } | null {
  const s = data.toString('latin1');
  const start = s.indexOf('<?xml');
  const end = s.indexOf('</plist>', start);
  if (start < 0 || end < 0) return null;
  const plist = s.slice(start, end);
  const val = (key: string, tag: string): string | undefined =>
    new RegExp(`<key>${key}</key>\\s*<${tag}>([^<]*)</${tag}>`).exec(plist)?.[1];
  const exp = val('ExpirationDate', 'date');
  if (!exp) return null;
  const team = /<key>TeamIdentifier<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(plist)?.[1] ?? '';
  return { name: val('Name', 'string') ?? '', expires: new Date(exp), team };
}

export function certificates(data: Buffer): { subject: string; expires: Date }[] {
  const text = data.toString('latin1');
  const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  const certs = blocks ? blocks.map((b) => new X509Certificate(b)) : [new X509Certificate(data)];
  return certs.map((c) => ({ subject: c.subject.replace(/\n/g, ', '), expires: new Date(c.validTo) }));
}
