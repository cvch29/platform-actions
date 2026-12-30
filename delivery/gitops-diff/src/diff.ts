import { parseAllDocuments, parse as parseYaml, stringify } from 'yaml';

export interface App {
  env: string;
  service: string;
}

export interface AppSpec {
  service: string;
  namespace: string;
  sourceRepo: string;
  sourceRevision: string;
  chartRevision: string;
}

export function affected(files: string[], servicesByEnv: Record<string, string[]> = {}): App[] {
  const seen = new Map<string, App>();
  for (const f of files) {
    const m = /^envs\/(dev|qa|prod)\/([a-z0-9-]+)\/(app|values)\.yml$/.exec(f);
    if (m) seen.set(`${m[1]}/${m[2]}`, { env: m[1]!, service: m[2]! });
    const p = /^envs\/(dev|qa|prod)\/_platform\.yml$/.exec(f);
    if (p) for (const service of servicesByEnv[p[1]!] ?? []) seen.set(`${p[1]}/${service}`, { env: p[1]!, service });
  }
  return [...seen.values()].sort((a, b) => `${a.env}/${a.service}`.localeCompare(`${b.env}/${b.service}`));
}

export function parseApp(text: string): AppSpec {
  const a = parseYaml(text) as Record<string, unknown>;
  const get = (k: string): string => {
    const v = a?.[k];
    if (typeof v !== 'string' || !v) throw new Error(`app.yml sin ${k}`);
    return v;
  };
  return {
    service: get('service'),
    namespace: get('namespace'),
    sourceRepo: get('sourceRepo'),
    sourceRevision: get('sourceRevision'),
    chartRevision: get('chartRevision'),
  };
}

export function githubRepo(url: string): { owner: string; repo: string } | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(\.git)?\/?$/.exec(url);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}

export function redactSecrets(manifests: string): string {
  return parseAllDocuments(manifests)
    .map((d) => d.toJS() as Record<string, unknown> | null)
    .filter((d): d is Record<string, unknown> => !!d)
    .map((d) => {
      if (d.kind === 'Secret')
        for (const k of ['data', 'stringData'])
          if (d[k] && typeof d[k] === 'object')
            d[k] = Object.fromEntries(Object.keys(d[k] as object).map((x) => [x, '***']));
      return stringify(d);
    })
    .join('---\n');
}

export interface Result {
  app: App;
  diff: string;
  note?: string;
}

export function commentBody(results: Result[], limit = 60_000): string {
  if (!results.length) return '### GitOps diff\nEl PR no cambia apps de `envs/`.';
  const lines = ['### GitOps diff', '', '| App | Cambios |', '|---|---|'];
  for (const r of results) {
    const add = r.diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
    const del = r.diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
    lines.push(
      `| \`${r.app.env}/${r.app.service}\` | ${r.note ?? (r.diff ? `+${add} −${del}` : 'sin cambios en los manifiestos')} |`,
    );
  }
  let body = lines.join('\n');
  let truncated = false;
  for (const r of results.filter((x) => x.diff)) {
    const block = `\n\n<details><summary><code>${r.app.env}/${r.app.service}</code></summary>\n\n\`\`\`diff\n${r.diff}\n\`\`\`\n</details>`;
    if (body.length + block.length > limit) {
      truncated = true;
      continue;
    }
    body += block;
  }
  if (truncated) body += '\n\n_Diff truncado por tamaño: ver el resumen del job._';
  return body;
}
