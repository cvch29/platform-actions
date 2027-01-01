import { writeFile } from 'node:fs/promises';

import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { bySquad, overdue, parseSla, severity, type Alert, type Sla } from './sla.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const gh = client(str('token', { required: true }));
  let sla: Sla;
  try {
    sla = parseSla(core.getInput('sla'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const now = new Date();
  const alerts: Alert[] = [];
  const failed: string[] = [];
  const add = async (name: string, load: () => Promise<Alert[]>): Promise<void> => {
    try {
      alerts.push(...(await load()));
    } catch (e) {
      failed.push(name);
      log.warn(`${name}: no se pudo leer (${message(e)})`);
    }
  };
  const q = { org, state: 'open' as const, per_page: 100 };
  await add('Code scanning', async () =>
    (await gh.paginate(gh.rest.codeScanning.listAlertsForOrg, q)).map((a) => ({
      repo: a.repository.name,
      type: 'code' as const,
      severity: severity(a.rule.security_severity_level ?? a.rule.severity),
      created: a.created_at,
      url: a.html_url,
    })),
  );
  await add('Dependabot', async () =>
    (await gh.paginate(gh.rest.dependabot.listAlertsForOrg, q)).map((a) => ({
      repo: a.repository.name,
      type: 'dependency' as const,
      severity: severity(a.security_advisory.severity),
      created: a.created_at,
      url: a.html_url,
    })),
  );
  await add('Secret scanning', async () =>
    (await gh.paginate(gh.rest.secretScanning.listAlertsForOrg, q)).map((a) => ({
      repo: a.repository?.name ?? '',
      type: 'secret' as const,
      severity: 'critical' as const,
      created: a.created_at ?? now.toISOString(),
      url: a.html_url ?? '',
    })),
  );
  if (failed.length === 3) fail('No se pudo leer ninguna fuente de alertas (¿permisos de la App o licencia GHAS?)');

  const props = (await gh.paginate('GET /orgs/{org}/properties/values', { org, per_page: 100 })) as {
    repository_name: string;
    properties: { property_name: string; value: unknown }[];
  }[];
  const owners = new Map(
    props.map((p) => {
      const get = (k: string): string => String(p.properties.find((x) => x.property_name === k)?.value ?? '');
      const grupo = get('cp_squad') || get('cp_team');
      return [p.repository_name, get('cp_vertical') && grupo ? `${get('cp_vertical')}/${grupo}` : ''];
    }),
  );
  const rows = bySquad(alerts, (r) => owners.get(r) || '(sin dueño)', sla, now);
  const late = alerts.filter((a) => overdue(a, sla, now));

  const path = str('csv-path', { required: true, pattern: /^[A-Za-z0-9._-]+\.csv$/ });
  const csv = alerts.map((a) =>
    [owners.get(a.repo) || '', a.repo, a.type, a.severity, a.created, overdue(a, sla, now) ? 'si' : 'no', a.url].join(
      ',',
    ),
  );
  await writeFile(path, ['dueño,repositorio,tipo,severidad,creada,fuera_de_sla,url', ...csv].join('\n') + '\n');

  const s = core.summary.addHeading('Alertas de seguridad por equipo', 3);
  if (failed.length) s.addRaw(`⚠️ Reporte parcial: sin datos de ${failed.join(', ')}.`, true);
  s.addRaw(
    `SLA en días: crítica ${sla.critical} · alta ${sla.high} · media ${sla.medium} · baja ${sla.low}`,
    true,
  ).addTable([
    ['Vertical / squad o team', 'Abiertas', 'Críticas', 'Altas', 'Secretos', 'Fuera de SLA'].map((data) => ({
      data,
      header: true,
    })),
    ...rows.map((r) => [r.owner, r.open, r.critical, r.high, r.secrets, r.overdue].map(String)),
  ]);
  await s.write();
  core.setOutput('open', alerts.length);
  core.setOutput('overdue', late.length);
  core.setOutput('partial', failed.length > 0);
  core.setOutput(
    'facts',
    [
      `Abiertas: ${alerts.length}`,
      `Fuera de SLA: ${late.length}`,
      ...(failed.length ? [`Sin datos de: ${failed.join(', ')}`] : []),
      ...rows
        .slice(0, 8)
        .filter((r) => r.overdue)
        .map((r) => `${r.owner}: ${r.overdue} fuera de SLA`),
    ].join('\n'),
  );
}

run(main);
