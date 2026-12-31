import * as core from '@actions/core';

import { fail, run, runUrl } from '@platform-actions/lib/action';
import { request } from '@platform-actions/lib/http';
import { choice, list, str } from '@platform-actions/lib/inputs';
import { log } from '@platform-actions/lib/log';

import { buildCard, parsePairs, type Status } from './card.js';

async function main(): Promise<void> {
  const webhook = core.getInput('webhook-url');
  if (!webhook) {
    log.skip('Sin webhook de Teams (secret TEAMS_WEBHOOK_URL): no se notifica');
    return;
  }
  if (
    !/^https:\/\/[A-Za-z0-9.-]+\.(logic\.azure\.com|environment\.api\.powerplatform\.com|webhook\.office\.com)(:\d+)?\//.test(
      webhook,
    )
  )
    fail('webhook-url debe ser un webhook https de Workflows (Power Automate / Logic Apps) de Teams');
  const status = choice('status', ['success', 'failure', 'warning', 'info'] as const) as Status;
  const title = str('title', { required: true, pattern: /^.{3,200}$/s, message: 'title: 3 a 200 caracteres' });
  const links = parsePairs(core.getInput('links'), '|');
  if (core.getInput('include-run-link') !== 'false') links.push(['Ver ejecución', runUrl()]);
  if (links.some(([, u]) => !/^https:\/\//.test(u))) fail('links: cada URL debe ser https');

  const payload = buildCard({
    title,
    status,
    message: core.getInput('message'),
    facts: parsePairs(core.getInput('facts'), ':'),
    links,
    mentions: list(core.getInput('mentions')),
  });
  await request(webhook, { method: 'POST', body: payload, retry: true });
  core.info(`Notificación enviada a Teams: ${title}`);
}

run(main);
