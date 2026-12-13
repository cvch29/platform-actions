import { glob, readFile } from 'node:fs/promises';

import * as core from '@actions/core';
import { getExecOutput } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { baseUrl, request } from '@platform-actions/lib/http';
import { bool, int } from '@platform-actions/lib/inputs';

import { certificates, daysLeft, level, parseDates, profileInfo, type Item, type Level } from './expiry.js';

async function p12(file: string): Promise<Buffer> {
  const password = core.getInput('p12-password');
  if (password) core.setSecret(password);
  const env = { ...(process.env as Record<string, string>), P12_PASSWORD: password };
  const args = ['pkcs12', '-in', file, '-nokeys', '-passin', 'env:P12_PASSWORD'];
  for (const extra of [[], ['-legacy']]) {
    const r = await getExecOutput('openssl', [...args, ...extra], { ignoreReturnCode: true, silent: true, env });
    if (r.exitCode === 0) return Buffer.from(r.stdout);
  }
  throw new Error('no se pudo abrir el P12 (¿password incorrecto?)');
}

async function fromFiles(patterns: string): Promise<Item[]> {
  const out: Item[] = [];
  for (const p of patterns
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (p.startsWith('/') || p.split('/').includes('..')) fail(`patrón fuera del workspace: ${p}`);
    for await (const f of glob(p)) {
      try {
        if (f.endsWith('.mobileprovision')) {
          const info = profileInfo(await readFile(f));
          if (!info) throw new Error('perfil sin ExpirationDate');
          out.push({
            kind: 'provisioning profile',
            name: info.name || f,
            expires: info.expires,
            detail: info.team && `team ${info.team}`,
          });
          continue;
        }
        const data = /\.(p12|pfx)$/i.test(f) ? await p12(f) : await readFile(f);
        for (const c of certificates(data))
          out.push({ kind: 'certificado', name: f, expires: c.expires, detail: c.subject });
      } catch (e) {
        core.warning(`${f}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return out;
}

async function sonar(url: string, token: string): Promise<Item[]> {
  const auth = { authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}` };
  const r = await request<{ login: string; userTokens: { name: string; expirationDate?: string; type?: string }[] }>(
    `${url}/api/user_tokens/search`,
    { headers: auth },
  );
  return r.userTokens.map((t) => ({
    kind: 'token SonarQube',
    name: `${r.login}/${t.name}`,
    expires: t.expirationDate ? new Date(t.expirationDate) : null,
    detail: t.expirationDate ? t.type : 'sin vencimiento',
  }));
}

async function dynatrace(url: string, token: string): Promise<Item[]> {
  const r = await request<{ name: string; expirationDate?: string }>(`${url}/api/v2/apiTokens/lookup`, {
    method: 'POST',
    headers: { authorization: `Api-Token ${token}` },
    body: { token },
    retry: true,
  });
  return [
    {
      kind: 'token Dynatrace',
      name: r.name,
      expires: r.expirationDate ? new Date(r.expirationDate) : null,
      detail: r.expirationDate ? '' : 'sin vencimiento',
    },
  ];
}

const ICON: Record<Level, string> = { expired: '🔴', warning: '🟠', ok: '🟢' };

async function main(): Promise<void> {
  const warnDays = int('warn-days', 1, 365);
  const failOnExpired = bool('fail-on-expired');
  const now = new Date();

  const items: Item[] = [];
  try {
    items.push(...parseDates(core.getInput('dates')));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  items.push(...(await fromFiles(core.getInput('files'))));
  const sonarToken = core.getInput('sonar-token');
  if (sonarToken) {
    core.setSecret(sonarToken);
    items.push(...(await sonar(baseUrl(core.getInput('sonar-host-url'), 'sonar-host-url'), sonarToken)));
  }
  const dtToken = core.getInput('dynatrace-token');
  if (dtToken) {
    core.setSecret(dtToken);
    items.push(...(await dynatrace(baseUrl(core.getInput('dynatrace-url'), 'dynatrace-url'), dtToken)));
  }

  const rows = items
    .map((i) => ({
      ...i,
      level: level(i.expires, now, warnDays),
      days: i.expires ? daysLeft(i.expires, now) : Infinity,
    }))
    .sort((a, b) => a.days - b.days);
  const expired = rows.filter((r) => r.level === 'expired');
  const warning = rows.filter((r) => r.level === 'warning');

  for (const r of [...expired, ...warning]) {
    const msg = `${r.kind} ${r.name}: ${r.level === 'expired' ? `vencido hace ${-r.days} día(s)` : `vence en ${r.days} día(s)`} (${r.expires!.toISOString().slice(0, 10)})`;
    if (r.level === 'expired') core.error(msg);
    else core.warning(msg);
  }

  const date = (d: Date | null): string => (d ? d.toISOString().slice(0, 10) : '-');
  await core.summary
    .addHeading('Vencimiento de credenciales', 3)
    .addRaw(`Aviso con ${warnDays} día(s) de anticipación · ${rows.length} credencial(es) revisadas.`, true)
    .addTable([
      ['', 'Tipo', 'Nombre', 'Vence', 'Días', 'Detalle'].map((h) => ({ data: h, header: true })),
      ...rows.map((r) => [
        ICON[r.level],
        r.kind,
        r.name,
        date(r.expires),
        Number.isFinite(r.days) ? String(r.days) : '-',
        r.detail ?? '',
      ]),
    ])
    .write();

  const report = [...expired, ...warning]
    .map((r) => `${ICON[r.level]} ${r.kind} **${r.name}**: ${date(r.expires)} (${r.days} días)`)
    .join('\n');
  core.setOutput('expired', expired.length);
  core.setOutput('expiring', warning.length);
  core.setOutput('report', report);
  if (failOnExpired && expired.length) fail(`${expired.length} credencial(es) vencida(s)`);
}

run(main);
