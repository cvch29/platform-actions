import { readFile } from 'node:fs/promises';

import * as core from '@actions/core';
import { context } from '@actions/github';
import lint from '@commitlint/lint';

import { fail, run } from '@platform-actions/lib/action';
import { client, message } from '@platform-actions/lib/github';
import { bool, str } from '@platform-actions/lib/inputs';

import { conventionalParser, resolveRules } from './config.js';

async function main(): Promise<void> {
  const configFile = str('config-file', {
    required: true,
    pattern: /^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/,
    message: 'config-file inválido',
  });
  const signed = bool('require-signed-commits');
  const merges = bool('allow-merge-commits');
  const pr = context.payload.pull_request?.number;
  if (!pr) fail('commit-lint se ejecuta en eventos pull_request');

  const text = await readFile(configFile, 'utf8').catch(() =>
    fail(`No existe ${configFile} (requiere checkout del repo)`),
  );
  let config: ReturnType<typeof resolveRules>;
  try {
    config = resolveRules(text);
  } catch (e) {
    fail(`${configFile}: ${message(e)}`);
  }
  const parser = await conventionalParser();

  const gh = client(str('github-token', { required: true }));
  const commits = await gh.paginate(gh.rest.pulls.listCommits, { ...context.repo, pull_number: pr, per_page: 100 });
  if (commits.length === 0)
    fail(
      `El PR #${pr} no tiene commits por delante de la rama base: la rama quedó igual a la base (¿falló el commit antes del push?). Crea el commit y vuelve a hacer push.`,
    );

  const errors: string[] = [];
  const rows: string[][] = [];
  for (const c of commits) {
    const short = c.sha.slice(0, 7);
    const header = c.commit.message.split('\n')[0] ?? '';
    const problems: string[] = [];
    if (!merges && c.parents.length > 1) problems.push('merge commit no permitido, usa rebase');
    if (signed && !c.commit.verification?.verified)
      problems.push(`sin firma verificada (${c.commit.verification?.reason})`);
    if (c.parents.length <= 1) {
      const res = await lint(c.commit.message, config.rules, {
        parserOpts: parser,
        defaultIgnores: config.defaultIgnores,
      });
      problems.push(...res.errors.map((e) => `${e.name}: ${e.message}`));
      for (const w of res.warnings) core.warning(`${short} ${header} · ${w.name}: ${w.message}`);
    }
    for (const p of problems) errors.push(`${short} ${header} · ${p}`);
    rows.push([`<code>${short}</code>`, header, problems.length ? `❌ ${problems.join('<br>')}` : '✅']);
  }

  await core.summary
    .addHeading(`Commits del PR #${pr}`, 3)
    .addTable([['Commit', 'Mensaje', 'Resultado'].map((data) => ({ data, header: true })), ...rows])
    .write();
  core.info(`Commits revisados: ${commits.length}`);
  if (errors.length) fail(`Commits que no cumplen (${errors.length}):\n${errors.join('\n')}`);
}

run(main);
