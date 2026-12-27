import { X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { normalizeFingerprint, requireMacOS, validity } from '@platform-actions/lib/apple';
import { int, str } from '@platform-actions/lib/inputs';

import { bundleMatches, parsePlist, profileInfo, type ProfileType } from './profile.js';

const TYPES: readonly ProfileType[] = ['app-store', 'ad-hoc', 'development', 'enterprise'];

async function main(): Promise<void> {
  requireMacOS('profile-validate');
  const path = resolve(str('profile-path', { required: true }));
  const fingerprint = normalizeFingerprint(str('p12-fingerprint'));
  const bundle = str('bundle-id', { pattern: /^[A-Za-z0-9.*-]+$/ });
  const expected = str('expected-type');
  const warnDays = int('expiry-warning-days', 0, 365);
  if (expected && !(TYPES as readonly string[]).includes(expected)) fail(`expected-type debe ser ${TYPES.join('|')}`);
  if (!existsSync(path)) fail(`No existe el perfil: ${path}`);

  const cms = await getExecOutput('security', ['cms', '-D', '-i', path], { silent: true, ignoreReturnCode: true });
  if (cms.exitCode !== 0) fail(`${path} no es un .mobileprovision firmado válido`);
  const p = profileInfo(parsePlist(cms.stdout));
  if (!p.uuid) fail('El perfil no tiene UUID');

  const v = validity(p.created, p.expires, warnDays);
  const expires = p.expires.toISOString();
  const certs = p.certificates.map((c) => new X509Certificate(c));
  const fps = certs.map((c) => normalizeFingerprint(c.fingerprint));

  await core.summary
    .addHeading(`Perfil ${p.name}`, 3)
    .addTable([
      [
        { data: 'UUID', header: true },
        { data: 'Tipo', header: true },
        { data: 'Bundle id', header: true },
        { data: 'Team', header: true },
        { data: 'Vence', header: true },
        { data: 'Certificados', header: true },
      ],
      [p.uuid, p.type, p.bundleId, p.teamId, expires.slice(0, 10), String(certs.length)],
    ])
    .write();

  if (v.status === 'expired') fail(`El perfil ${p.name} venció el ${expires}`);
  if (v.status === 'expiring') core.warning(`El perfil ${p.name} vence en ${v.daysLeft} días (${expires})`);
  if (expected && p.type !== expected) fail(`El perfil ${p.name} es ${p.type}, se esperaba ${expected}`);
  if (bundle && !bundleMatches(p.bundleId, bundle))
    fail(`El perfil ${p.name} cubre ${p.bundleId}, no el bundle id ${bundle}`);
  if (fingerprint) {
    if (!fps.includes(fingerprint))
      fail(`El perfil ${p.name} no incluye el certificado del .p12 (SHA-1 ${fingerprint}): regenera el perfil`);
    core.info('El perfil incluye el certificado del .p12');
  }
  const expiredCerts = certs.filter((c) => new Date(c.validTo) <= new Date()).length;
  if (expiredCerts && expiredCerts === certs.length) fail(`Todos los certificados del perfil ${p.name} están vencidos`);

  core.setOutput('uuid', p.uuid);
  core.setOutput('name', p.name);
  core.setOutput('team-id', p.teamId);
  core.setOutput('bundle-id', p.bundleId);
  core.setOutput('type', p.type);
  core.setOutput('expires-at', expires);
  core.info(`Perfil vigente: ${p.name} (${p.uuid}) · ${p.type} · vence ${expires}`);
}

run(main);
