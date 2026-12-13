import * as core from '@actions/core';

import { fail, run } from '@platform-actions/lib/action';
import { client, tolerant } from '@platform-actions/lib/github';
import { bool, RX, str } from '@platform-actions/lib/inputs';

import { plan, type Property } from './plan.js';

async function main(): Promise<void> {
  const org = str('organization', { required: true, pattern: RX.org });
  const dry = bool('dry-run');
  const gh = client(str('token', { required: true }));
  if (
    (await tolerant(
      gh.rest.users.getByUsername({ username: org }).then((r) => r.data.type),
      '',
    )) !== 'Organization'
  )
    fail(`${org} no es una organización: las custom properties solo existen en organizaciones`);
  let current: Property[];
  try {
    current = (await gh.request('GET /orgs/{org}/properties/schema', { org })).data as Property[];
  } catch {
    fail('No se pudo leer el esquema (la App necesita organization custom properties: admin)');
  }

  const items = plan(current);
  await core.summary
    .addHeading(`Custom properties de <code>${org}</code>${dry ? ' (dry-run)' : ''}`, 3)
    .addTable([
      ['Propiedad', 'Tipo', 'Valores permitidos', 'Acción'].map((data) => ({ data, header: true })),
      ...items.map((i) => [
        `<code>${i.want.property_name}</code>`,
        i.want.value_type,
        i.want.allowed_values?.join(', ') || 'texto libre',
        i.action + (i.currentType ? ` (hoy es ${i.currentType})` : ''),
      ]),
    ])
    .write();

  const conflicts = items.filter((i) => i.action === 'conflicto').map((i) => i.want.property_name);
  if (conflicts.length)
    fail(
      `Tipo distinto al estándar en: ${conflicts.join(', ')} (cámbialo a mano en la organización; borrar la propiedad borra sus valores en todos los repos)`,
    );
  const changes = items.filter((i) => i.action === 'crear' || i.action === 'actualizar').map((i) => i.want);
  const changed = changes.map((p) => p.property_name).join(',');
  core.setOutput('changed', changed);
  if (!changed) return core.info('Sin cambios: el esquema ya cumple el estándar');
  if (dry) return core.notice(`dry-run: se crearían/actualizarían ${changed}`);
  await gh.request('PATCH /orgs/{org}/properties/schema', { org, properties: changes } as never);
  core.notice(`Custom properties aplicadas: ${changed}`);
}

run(main);
