import * as core from '@actions/core';

import { fail, run, workflowRepo } from '@platform-actions/lib/action';
import { blocking, parseFreezes, type Freeze } from '@platform-actions/lib/freeze';

async function main(): Promise<void> {
  const repo = workflowRepo().split('/')[1] ?? '';
  let freezes: Freeze[];
  try {
    freezes = parseFreezes(core.getInput('freeze-json'));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const hits = blocking(freezes, new Date(), repo);
  core.setOutput('frozen', hits.length > 0);
  if (hits.length)
    fail(
      `Producción congelada: ${hits.map((f) => `${f.reason || f.id} (hasta ${f.to})`).join('; ')}. Excepciones: equipo de plataforma`,
    );
  core.info('Sin congelamiento vigente');
}

run(main);
