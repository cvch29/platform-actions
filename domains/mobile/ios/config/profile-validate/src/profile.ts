import { XMLParser } from 'fast-xml-parser';

type Node = Record<string, unknown>;
export type PlistValue = string | number | boolean | Date | Buffer | PlistValue[] | { [k: string]: PlistValue };

const tagOf = (n: Node) => Object.keys(n).find((k) => k !== ':@' && k !== '#text');

function text(children: Node[]): string {
  return children.map((c) => (c['#text'] === undefined ? '' : String(c['#text']))).join('');
}

function elements(children: Node[]): Node[] {
  return children.filter((c) => tagOf(c) !== undefined);
}

function toValue(node: Node): PlistValue {
  const tag = tagOf(node);
  const children = (tag ? node[tag] : []) as Node[];
  switch (tag) {
    case 'dict': {
      const out: { [k: string]: PlistValue } = {};
      const els = elements(children);
      for (let i = 0; i < els.length; i += 2) {
        const k = els[i];
        const v = els[i + 1];
        if (!k || tagOf(k) !== 'key' || !v) throw new Error('plist: dict mal formado');
        out[text(k.key as Node[])] = toValue(v);
      }
      return out;
    }
    case 'array':
      return elements(children).map(toValue);
    case 'string':
      return text(children);
    case 'integer':
    case 'real':
      return Number(text(children));
    case 'true':
      return true;
    case 'false':
      return false;
    case 'date':
      return new Date(text(children));
    case 'data':
      return Buffer.from(text(children).replace(/\s+/g, ''), 'base64');
    default:
      throw new Error(`plist: tipo no soportado ${tag}`);
  }
}

export function parsePlist(xml: string): PlistValue {
  const doc = new XMLParser({ preserveOrder: true, ignoreAttributes: true, parseTagValue: false }).parse(xml) as Node[];
  const plist = doc.find((n) => tagOf(n) === 'plist');
  if (!plist) throw new Error('plist: no se encontró el elemento <plist>');
  const root = elements(plist.plist as Node[])[0];
  if (!root) throw new Error('plist: vacío');
  return toValue(root);
}

export type ProfileType = 'app-store' | 'ad-hoc' | 'development' | 'enterprise';

export type ProfileInfo = {
  uuid: string;
  name: string;
  teamId: string;
  teamName: string;
  appIdName: string;
  bundleId: string;
  created: Date;
  expires: Date;
  type: ProfileType;
  certificates: Buffer[];
};

const s = (v: PlistValue | undefined) => (typeof v === 'string' ? v : '');

export function profileInfo(plist: PlistValue): ProfileInfo {
  if (typeof plist !== 'object' || Array.isArray(plist) || plist instanceof Date || Buffer.isBuffer(plist))
    throw new Error('El perfil no es un diccionario plist');
  const p = plist as { [k: string]: PlistValue };
  const ent = (p.Entitlements ?? {}) as { [k: string]: PlistValue };
  const teamId = s((p.TeamIdentifier as PlistValue[] | undefined)?.[0]);
  const prefix = s((p.ApplicationIdentifierPrefix as PlistValue[] | undefined)?.[0]) || teamId;
  const appId = s(ent['application-identifier']);
  const bundleId = prefix && appId.startsWith(`${prefix}.`) ? appId.slice(prefix.length + 1) : appId;
  let type: ProfileType = 'app-store';
  if (p.ProvisionsAllDevices === true) type = 'enterprise';
  else if (Array.isArray(p.ProvisionedDevices)) type = ent['get-task-allow'] === true ? 'development' : 'ad-hoc';
  const expires = p.ExpirationDate instanceof Date ? p.ExpirationDate : new Date(NaN);
  const created = p.CreationDate instanceof Date ? p.CreationDate : new Date(0);
  const certificates = ((p.DeveloperCertificates as PlistValue[] | undefined) ?? []).filter((c): c is Buffer =>
    Buffer.isBuffer(c),
  );
  return {
    uuid: s(p.UUID),
    name: s(p.Name),
    teamId,
    teamName: s(p.TeamName),
    appIdName: s(p.AppIDName),
    bundleId,
    created,
    expires,
    type,
    certificates,
  };
}

export function bundleMatches(pattern: string, bundleId: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return bundleId.startsWith(pattern.slice(0, -1));
  return pattern === bundleId;
}
