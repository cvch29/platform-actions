import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fail } from './action.js';

export function requireMacOS(action: string): void {
  if (process.platform !== 'darwin')
    fail(`${action} requiere un runner macOS (plataforma actual: ${process.platform})`);
}

export function normalizeFingerprint(value: string): string {
  return value
    .replace(/^.*=/, '')
    .replace(/[^0-9A-Fa-f]/g, '')
    .toUpperCase();
}

export type Validity = { status: 'valid' | 'expiring' | 'expired' | 'not-yet-valid'; daysLeft: number };

export function validity(notBefore: Date, notAfter: Date, warnDays: number, now = new Date()): Validity {
  if (Number.isNaN(notAfter.getTime())) fail('Fecha de expiración inválida');
  const daysLeft = Math.floor((notAfter.getTime() - now.getTime()) / 86_400_000);
  if (now < notBefore) return { status: 'not-yet-valid', daysLeft };
  if (now >= notAfter) return { status: 'expired', daysLeft };
  if (daysLeft <= warnDays) return { status: 'expiring', daysLeft };
  return { status: 'valid', daysLeft };
}

export type SigningIdentity = {
  commonName: string;
  codeSignIdentity: string;
  createdBy: string;
  developmentTeam: string;
  fingerprint: string;
  notBefore: Date;
  notAfter: Date;
};

function subjectField(subject: string, key: string): string {
  for (const line of subject.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && line.slice(0, i).trim() === key) return line.slice(i + 1).trim();
  }
  return '';
}

export function signingIdentity(cert: X509Certificate): SigningIdentity {
  const commonName = subjectField(cert.subject, 'CN');
  const colon = commonName.indexOf(':');
  return {
    commonName,
    codeSignIdentity: colon === -1 ? commonName : commonName.slice(0, colon).trim(),
    createdBy: colon === -1 ? '' : commonName.slice(colon + 1).trim(),
    developmentTeam: subjectField(cert.subject, 'OU'),
    fingerprint: normalizeFingerprint(cert.fingerprint),
    notBefore: new Date(cert.validFrom),
    notAfter: new Date(cert.validTo),
  };
}

export function firstPemCertificate(pem: string): X509Certificate {
  const m = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  if (!m) fail('No se encontró un bloque CERTIFICATE');
  return new X509Certificate(m[0]);
}

export function loadP8(value: string): string {
  const v = value.trim();
  if (!v) fail('Falta la llave .p8 de App Store Connect');
  let pem: string;
  if (v.includes('-----BEGIN')) pem = v;
  else if (!/[\r\n]/.test(v) && v.length < 1024 && existsSync(v)) pem = readFileSync(v, 'utf8');
  else if (/^[A-Za-z0-9+/=\s]+$/.test(v)) pem = Buffer.from(v, 'base64').toString('utf8');
  else fail('La llave .p8 debe ser PEM, PEM en base64 o la ruta a un archivo .p8');
  try {
    createPrivateKey(pem);
  } catch (e) {
    fail(`La llave .p8 no es válida: ${e instanceof Error ? e.message : String(e)}`);
  }
  return `${pem.trim()}\n`;
}

export const APPLE_RX = {
  keyId: /^[A-Z0-9]{10}$/,
  issuerId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  appId: /^\d{6,15}$/,
  bundleVersion: /^\d+(\.\d+){0,2}$/,
  shortVersion: /^\d+(\.\d+){0,2}$/,
  teamId: /^[A-Z0-9]{10}$/,
  buildSetting: /^[A-Z][A-Z0-9_]*(\[[A-Za-z0-9_=*,.-]+\])*$/,
  name: /^[A-Za-z0-9 ._()+-]{1,120}$/,
} as const;

export function xcodeContainer(cwd: string, workspace: string, project: string): [string, string] {
  if (workspace && project) fail('Indica workspace o project, no ambos');
  if (workspace) {
    if (!existsSync(resolve(cwd, workspace))) fail(`No existe el workspace ${workspace}`);
    return ['-workspace', workspace];
  }
  if (project) {
    if (!existsSync(resolve(cwd, project))) fail(`No existe el proyecto ${project}`);
    return ['-project', project];
  }
  const files = readdirSync(cwd).sort();
  const [ws, ...moreWs] = files.filter((f) => f.endsWith('.xcworkspace'));
  if (moreWs.length) fail(`Hay varios .xcworkspace en ${cwd}; indica workspace`);
  if (ws) return ['-workspace', ws];
  const [pj, ...morePj] = files.filter((f) => f.endsWith('.xcodeproj'));
  if (morePj.length) fail(`Hay varios .xcodeproj en ${cwd}; indica project`);
  if (pj) return ['-project', pj];
  fail(`No hay .xcworkspace ni .xcodeproj en ${cwd}`);
}
