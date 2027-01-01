import { writeFile } from 'node:fs/promises';

import * as core from '@actions/core';

import { run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { int, RX, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { countByKind, reviewCollaborators, reviewTeams, toCsv, type Finding } from './review.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const admin = str('admin-team', { required: true, pattern: RX.team });
  const security = str('security-team', { pattern: RX.team });
  const days = int('inactive-days', 30, 365);
  const gh = client(str('token', { required: true }));
  const findings: Finding[] = [];
  const unread: string[] = [];

  const owners = await gh.paginate(gh.rest.orgs.listMembers, { org, role: 'admin', per_page: 100 });
  for (const o of owners)
    findings.push({ kind: 'owner de la organización', who: o.login, where: org, detail: 'admin' });
  const outside = new Set(
    (await gh.paginate(gh.rest.orgs.listOutsideCollaborators, { org, per_page: 100 })).map((u) => u.login),
  );

  const props = new Map(
    (
      (await gh.paginate('GET /orgs/{org}/properties/values', { org, per_page: 100 })) as {
        repository_name: string;
        properties: { property_name: string; value: unknown }[];
      }[]
    ).map((p) => [
      p.repository_name,
      Object.fromEntries(p.properties.map((x) => [x.property_name, String(x.value ?? '')])),
    ]),
  );
  const repos = (await gh.paginate(gh.rest.repos.listForOrg, { org, per_page: 100 })).filter((r) => !r.archived);
  for (const r of repos) {
    try {
      const users = await gh.paginate(gh.rest.repos.listCollaborators, {
        owner: org,
        repo: r.name,
        affiliation: 'direct',
        per_page: 100,
      });
      findings.push(
        ...reviewCollaborators(
          r.name,
          users.map((u) => ({ login: u.login, role: u.role_name, outside: outside.has(u.login) })),
        ),
      );
      const own = props.get(r.name);
      if (own?.cp_vertical) {
        const teams = await gh.paginate(gh.rest.repos.listTeams, { owner: org, repo: r.name, per_page: 100 });
        findings.push(...reviewTeams(r.name, teams, own.cp_vertical, [admin, security].filter(Boolean)));
      }
    } catch (e) {
      unread.push(r.name);
      log.warn(`${r.name}: ${message(e)}`);
    }
  }

  const orgId = (await gh.rest.orgs.get({ org })).data.node_id;
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  for (const m of await gh.paginate(gh.rest.orgs.listMembers, { org, per_page: 100 })) {
    try {
      const r = await gh.graphql<{
        user: {
          contributionsCollection: { hasAnyContributions: boolean; hasAnyRestrictedContributions: boolean };
        } | null;
      }>(
        'query($l: String!, $o: ID!, $f: DateTime!) { user(login: $l) { contributionsCollection(organizationID: $o, from: $f) { hasAnyContributions hasAnyRestrictedContributions } } }',
        { l: m.login, o: orgId, f: from },
      );
      const c = r.user?.contributionsCollection;
      if (c && !c.hasAnyContributions && !c.hasAnyRestrictedContributions)
        findings.push({ kind: 'sin contribuciones', who: m.login, where: org, detail: `${days} días` });
    } catch (e) {
      unread.push(`@${m.login}`);
      log.warn(`actividad de ${m.login}: ${message(e)}`);
    }
  }

  const path = str('csv-path', { required: true, pattern: /^[A-Za-z0-9._-]+\.csv$/ });
  await writeFile(path, toCsv(findings));
  const counts = countByKind(findings);
  const s = core.summary
    .addHeading(`Revisión de accesos de ${org}`, 3)
    .addRaw(`${repos.length} repositorios activos. Detalle en el CSV (artifact).`, true)
    .addTable([
      ['Hallazgo', 'Cantidad'].map((data) => ({ data, header: true })),
      ...counts.map(([k, n]) => [k, String(n)]),
    ]);
  if (unread.length)
    s.addRaw(`⚠️ Sin datos de: ${unread.slice(0, 30).join(', ')}${unread.length > 30 ? '…' : ''}`, true);
  await s.write();
  core.setOutput('count', findings.length);
  core.setOutput(
    'facts',
    [
      ...counts.map(([k, n]) => `${k}: ${n}`),
      ...(unread.length ? [`Sin datos: ${unread.length} elemento(s)`] : []),
    ].join('\n'),
  );
}

run(main);
