import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import * as core from '@actions/core';
import { exec } from '@actions/exec';

import { fail, run } from '@platform-actions/lib/action';
import { APPLE_RX } from '@platform-actions/lib/apple';
import { str } from '@platform-actions/lib/inputs';

import { lines, parseCopies, parseVariables, replacePlaceholders, setProjectVersion } from './config.js';

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

async function main(): Promise<void> {
  const cwd = resolve(str('working-directory') || '.');
  if (!existsSync(cwd)) fail(`No existe working-directory: ${cwd}`);
  const files = lines(core.getInput('files')).map((f) => resolve(cwd, f));
  const variables = wrap(() => parseVariables(core.getInput('variables')));
  const project = str('project');
  const version = str('version-name', { pattern: APPLE_RX.shortVersion });
  const build = str('build-number', { pattern: APPLE_RX.bundleVersion });
  const copies = wrap(() => parseCopies(core.getInput('copy')));
  if (files.length && !variables.length) fail('files requiere variables');
  if (variables.length && !files.length) fail('variables requiere files');
  if ((version || build) && !project) fail('version-name y build-number requieren project');
  const pbx = project ? join(resolve(cwd, project), 'project.pbxproj') : '';
  if (pbx && !existsSync(pbx)) fail(`No existe ${pbx}`);
  for (const f of files) if (!existsSync(f)) fail(`No existe ${f}`);
  for (const { src } of copies) if (!existsSync(resolve(cwd, src))) fail(`No existe ${resolve(cwd, src)}`);

  if (variables.length) {
    const values: Record<string, string> = {};
    const missing = variables.filter((v) => process.env[v.env] === undefined || process.env[v.env] === '');
    if (missing.length) fail(`Variables de entorno vacías o ausentes: ${missing.map((v) => v.env).join(', ')}`);
    for (const v of variables) {
      const value = process.env[v.env] ?? '';
      values[v.placeholder] = value;
      core.setSecret(value);
    }
    const total: Record<string, number> = Object.fromEntries(variables.map((v) => [v.placeholder, 0]));
    for (const f of files) {
      const { text, counts } = replacePlaceholders(readFileSync(f, 'utf8'), values);
      writeFileSync(f, text);
      const n = Object.values(counts).reduce((a, b) => a + b, 0);
      for (const [k, c] of Object.entries(counts)) total[k] = (total[k] ?? 0) + c;
      core.info(`${f}: ${n} reemplazo(s)`);
    }
    const unused = Object.entries(total).filter(([, c]) => c === 0);
    for (const [k] of unused) core.warning(`El placeholder ${k} no aparece en ningún archivo`);
  }

  if (pbx) {
    const r = setProjectVersion(readFileSync(pbx, 'utf8'), version, build);
    if (version && r.marketing === 0) fail(`No hay MARKETING_VERSION en ${pbx}`);
    if (build && r.current === 0) fail(`No hay CURRENT_PROJECT_VERSION en ${pbx}`);
    writeFileSync(pbx, r.text);
    if (version) core.info(`MARKETING_VERSION = ${version} (${r.marketing} configuraciones)`);
    if (build) core.info(`CURRENT_PROJECT_VERSION = ${build} (${r.current} configuraciones)`);
  }

  for (const { src, dest } of copies) {
    const from = resolve(cwd, src);
    const to = resolve(cwd, dest);
    if (!existsSync(from)) fail(`No existe ${from}`);
    if (from.endsWith('.plist') && (await exec('plutil', ['-lint', from], { ignoreReturnCode: true })) !== 0) {
      fail(`${from} no es un plist válido`);
    }
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    core.info(`Copiado ${src} -> ${dest}`);
  }
}

run(main);
