import { createSign } from 'node:crypto';

import * as core from '@actions/core';

import { fail } from '@platform-actions/lib/action';
import { request } from '@platform-actions/lib/http';

import { worst, type Health, type Release } from './decide.js';

const SCOPES =
  'https://www.googleapis.com/auth/androidpublisher https://www.googleapis.com/auth/playdeveloperreporting';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export async function accessToken(json: string): Promise<string> {
  let sa: { client_email?: string; private_key?: string };
  try {
    sa = JSON.parse(json) as typeof sa;
  } catch {
    fail('service-account-json no es un JSON válido');
  }
  if (!sa.client_email || !sa.private_key) fail('service-account-json sin client_email o private_key');
  const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: SCOPES, aud: TOKEN_URL, iat: now, exp: now + 900 })}`;
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url')}`;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) fail(`Google rechazó la service account (HTTP ${res.status})`);
  const { access_token: token } = (await res.json()) as { access_token: string };
  core.setSecret(token);
  return token;
}

interface DateTime {
  year: number;
  month: number;
  day: number;
}

export async function vitals(token: string, pkg: string, versionCode: string, days: number): Promise<Health | null> {
  const headers = { authorization: `Bearer ${token}` };
  const query = async (set: 'crashRateMetricSet' | 'anrRateMetricSet', metric: string) => {
    const url = `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${pkg}/${set}`;
    const info = await request<{
      freshnessInfo?: { freshnesses?: { aggregationPeriod: string; latestEndTime: DateTime }[] };
    }>(url, { headers });
    const end = info.freshnessInfo?.freshnesses?.find((f) => f.aggregationPeriod === 'DAILY')?.latestEndTime;
    if (!end) return null;
    const start = new Date(Date.UTC(end.year, end.month - 1, end.day - days));
    const timeZone = { id: 'America/Los_Angeles' };
    const r = await request<{ rows?: Parameters<typeof worst>[0] }>(`${url}:query`, {
      method: 'POST',
      headers,
      retry: true,
      body: {
        timelineSpec: {
          aggregationPeriod: 'DAILY',
          startTime: {
            year: start.getUTCFullYear(),
            month: start.getUTCMonth() + 1,
            day: start.getUTCDate(),
            timeZone,
          },
          endTime: { year: end.year, month: end.month, day: end.day, timeZone },
        },
        dimensions: ['versionCode'],
        metrics: [metric, 'distinctUsers'],
        filter: `versionCode = ${versionCode}`,
      },
    });
    return r.rows?.length ? worst(r.rows, metric) : null;
  };
  const crash = await query('crashRateMetricSet', 'userPerceivedCrashRate');
  const anr = await query('anrRateMetricSet', 'userPerceivedAnrRate');
  if (!crash || !anr) return null;
  return { crashRate: crash.rate, anrRate: anr.rate, users: Math.min(crash.users, anr.users) };
}

export class Publisher {
  private readonly base: string;
  private readonly headers: Record<string, string>;
  private edit = '';

  constructor(token: string, pkg: string) {
    this.base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}/edits`;
    this.headers = { authorization: `Bearer ${token}` };
  }

  async production(): Promise<Release[]> {
    this.edit = (await request<{ id: string }>(this.base, { method: 'POST', headers: this.headers, body: {} })).id;
    return (
      (
        await request<{ releases?: Release[] }>(`${this.base}/${this.edit}/tracks/production`, {
          headers: this.headers,
        })
      ).releases ?? []
    );
  }

  async save(releases: Release[]): Promise<void> {
    await request(`${this.base}/${this.edit}/tracks/production`, {
      method: 'PUT',
      headers: this.headers,
      body: { track: 'production', releases },
    });
    await request(`${this.base}/${this.edit}:commit`, { method: 'POST', headers: this.headers, body: {} });
  }

  async discard(): Promise<void> {
    if (this.edit)
      await request(`${this.base}/${this.edit}`, { method: 'DELETE', headers: this.headers }).catch(() => undefined);
  }
}
