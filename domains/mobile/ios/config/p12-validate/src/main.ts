import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { firstPemCertificate, signingIdentity, validity } from '@platform-actions/lib/apple';
import { int, str } from '@platform-actions/lib/inputs';

async function viaOpenssl(p12: string, password: string): Promise<string> {
  const env = { ...process.env, P12_PASS: password } as Record<string, string>;
  for (const extra of [[], ['-legacy']]) {
    const r = await getExecOutput(
      'openssl',
      ['pkcs12', '-in', p12, '-clcerts', '-nokeys', '-passin', 'env:P12_PASS', ...extra],
      { silent: true, ignoreReturnCode: true, env },
    );
    if (r.exitCode === 0 && r.stdout.includes('BEGIN CERTIFICATE')) return r.stdout;
  }
  return '';
}

async function viaKeychain(p12: string, password: string): Promise<string> {
  const kc = join(process.env.RUNNER_TEMP ?? tmpdir(), `p12-validate-${randomBytes(8).toString('hex')}.keychain-db`);
  const kcPass = randomBytes(24).toString('hex');
  core.setSecret(kcPass);
  try {
    const steps: string[][] = [
      ['create-keychain', '-p', kcPass, kc],
      ['import', p12, '-k', kc, '-P', password, '-f', 'pkcs12'],
    ];
    for (const args of steps) {
      const r = await getExecOutput('security', args, { silent: true, ignoreReturnCode: true });
      if (r.exitCode !== 0) return '';
    }
    const r = await getExecOutput('security', ['find-certificate', '-a', '-p', kc], {
      silent: true,
      ignoreReturnCode: true,
    });
    return r.exitCode === 0 ? r.stdout : '';
  } finally {
    await getExecOutput('security', ['delete-keychain', kc], { silent: true, ignoreReturnCode: true });
    rmSync(kc, { force: true });
  }
}

async function main(): Promise<void> {
  const p12 = resolve(str('p12-path', { required: true }));
  const password = core.getInput('p12-password', { required: true });
  core.setSecret(password);
  const warnDays = int('expiry-warning-days', 0, 365);
  if (!existsSync(p12)) fail(`No existe el archivo .p12: ${p12}`);

  let pem = await viaOpenssl(p12, password);
  if (!pem && process.platform === 'darwin') pem = await viaKeychain(p12, password);
  if (!pem) fail('No se pudo abrir el .p12: contraseña incorrecta o archivo inválido');

  const id = signingIdentity(firstPemCertificate(pem));
  const v = validity(id.notBefore, id.notAfter, warnDays);
  const expires = id.notAfter.toISOString();

  await core.summary
    .addHeading('Certificado de firma iOS', 3)
    .addTable([
      [
        { data: 'Tipo', header: true },
        { data: 'Team ID', header: true },
        { data: 'Vence', header: true },
        { data: 'Días', header: true },
      ],
      [id.codeSignIdentity, id.developmentTeam, expires.slice(0, 10), String(v.daysLeft)],
    ])
    .write();

  if (v.status === 'expired') fail(`El certificado "${id.commonName}" venció el ${expires}`);
  if (v.status === 'not-yet-valid') fail(`El certificado "${id.commonName}" aún no es válido`);
  if (v.status === 'expiring')
    core.warning(`El certificado "${id.commonName}" vence en ${v.daysLeft} días (${expires})`);
  if (!id.developmentTeam) core.warning('El certificado no trae OU (Team ID)');

  core.setOutput('common-name', id.commonName);
  core.setOutput('code-sign-identity', id.codeSignIdentity);
  core.setOutput('created-by', id.createdBy);
  core.setOutput('development-team', id.developmentTeam);
  core.setOutput('p12-fingerprint', id.fingerprint);
  core.setOutput('expires-at', expires);
  core.info(`Certificado vigente: ${id.codeSignIdentity} · ${id.developmentTeam} · vence ${expires}`);
}

run(main);
