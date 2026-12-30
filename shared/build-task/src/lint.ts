import type { Rule, Stack } from './allowlist.js';

const WORDS = /^[a-zA-Z0-9:._=,/-]+( [a-zA-Z0-9:._=,/-]+)*$/;
const SCRIPTS = /^[a-z0-9:_-]+( [a-z0-9:_-]+)*$/;
const RELEASE =
  /^:([a-z][a-z0-9_-]*):bundle((?:[A-Z][A-Za-z0-9]*)?)Release :([a-z][a-z0-9_-]*):assemble((?:[A-Z][A-Za-z0-9]*)?)Release$/;

const matches = (rx: RegExp) => (task: string) => rx.test(task);
const androidBuild = (task: string) => {
  const m = RELEASE.exec(task);
  return !!m && m[1] === m[3] && m[2] === m[4];
};

const FORMATS: Record<string, { pr?: (task: string) => boolean; build?: (task: string) => boolean }> = {
  android: { pr: matches(/^(:[a-zA-Z0-9_-]+)+( (:[a-zA-Z0-9_-]+)+)*$/), build: androidBuild },
  ios: { pr: matches(/^test -scheme [A-Za-z0-9_-]+$/), build: matches(/^archive -scheme [A-Za-z0-9_-]+$/) },
  'android-library': { pr: matches(/^:?[a-zA-Z0-9_-]+(:[a-zA-Z0-9_-]+)*( :?[a-zA-Z0-9_-]+(:[a-zA-Z0-9_-]+)*)*$/) },
  'ios-library': { pr: matches(/^test -scheme [A-Za-z][A-Za-z0-9_]*$/) },
  'react-native': { pr: matches(SCRIPTS) },
  java: { pr: matches(WORDS), build: matches(WORDS) },
  nodejs: { pr: matches(SCRIPTS), build: matches(SCRIPTS) },
  golang: {
    pr: matches(/^test( [a-zA-Z0-9:._=,/-]+)+$/),
    build: matches(/^build( -[a-zA-Z0-9._=,-]+)* \.\/[A-Za-z0-9/_-]+$/),
  },
  python: { pr: matches(/^pytest( [a-zA-Z0-9:._=,/-]+)*$/) },
  maven: { pr: matches(WORDS) },
  gradle: { pr: matches(WORDS) },
  npm: { pr: matches(SCRIPTS) },
};

const overlap = (a: string[] | undefined, b: string[] | undefined) => !a || !b || a.some((x) => b.includes(x));
const covers = (wide: string[] | undefined, narrow: string[] | undefined) =>
  !wide || (!!narrow && narrow.every((x) => wide.includes(x)));
const sameScope = (a: Rule, b: Rule) => overlap(a.verticales, b.verticales) && overlap(a.repos, b.repos);
const contains = (a: Rule, b: Rule) =>
  covers(a.verticales, b.verticales) &&
  covers(a.repos, b.repos) &&
  b.environments.every((e) => a.environments.includes(e));

export function lint(stacks: Record<string, Stack>): string[] {
  const problems: string[] = [];
  for (const [name, stack] of Object.entries(stacks)) {
    const formats = FORMATS[name];
    if (!formats) {
      problems.push(`${name}: stack sin workflow que lo use`);
      continue;
    }
    stack.tasks.forEach((rule, i) => {
      const where = `${name}.tasks[${i}] "${rule.task}"`;
      for (const environment of rule.environments) {
        const valid = environment === 'pr' ? formats.pr : formats.build;
        if (!valid) problems.push(`${where}: ${name} no usa task en ${environment}`);
        else if (!valid(rule.task)) problems.push(`${where}: formato no válido para ${environment}`);
      }
      const others = stack.tasks.filter((r, j) => j !== i && r.task === rule.task);
      for (const [a, b] of [
        ['calidad', 'produccion'],
        ['produccion', 'calidad'],
      ] as const)
        if (
          rule.environments.includes(a) &&
          ![rule, ...others].some((r) => r.environments.includes(b) && sameScope(r, rule))
        )
          problems.push(`${where}: está en ${a} y no en ${b}, y prod exige el mismo task que certificó QA`);
      if (
        stack.tasks.some(
          (r, j) => j !== i && r.task === rule.task && contains(r, rule) && (j < i || !contains(rule, r)),
        )
      )
        problems.push(`${where}: repetido, otra regla ya lo permite`);
    });
  }
  return problems;
}
