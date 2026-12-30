import { describe, expect, it } from 'vitest';

import { affected, commentBody, githubRepo, parseApp, redactSecrets } from '../src/diff.js';

describe('gitops-diff', () => {
  it('affected', () => {
    expect(
      affected([
        'envs/prod/ms-a/app.yml',
        'envs/prod/ms-a/values.yml',
        'envs/dev/ms-b/values.yml',
        'envs/qa/ms-c/values.yaml',
        'envs/qa/ms-c/app.yaml',
        'charts/microservice-base/values.yaml',
        'envs/README.md',
      ]),
    ).toEqual([
      { env: 'dev', service: 'ms-b' },
      { env: 'prod', service: 'ms-a' },
    ]);
  });

  it('affected: _platform.yml afecta a todos los servicios del ambiente', () => {
    expect(affected(['envs/qa/_platform.yml', 'envs/qa/ms-a/values.yml'], { qa: ['ms-a', 'ms-b'] })).toEqual([
      { env: 'qa', service: 'ms-a' },
      { env: 'qa', service: 'ms-b' },
    ]);
  });

  it('parseApp y githubRepo', () => {
    const a = parseApp(
      'service: ms-a\nnamespace: a\nteam: t\nsourceRepo: https://github.com/o/ms-a.git\nsourceRevision: v1.0.0\nchartRevision: microservice-base-1.2.0\n',
    );
    expect(a.chartRevision).toBe('microservice-base-1.2.0');
    expect(githubRepo(a.sourceRepo)).toEqual({ owner: 'o', repo: 'ms-a' });
    expect(githubRepo('https://gitlab.com/o/r')).toBeNull();
    expect(() => parseApp('service: x')).toThrow('namespace');
  });

  it('redactSecrets', () => {
    const out = redactSecrets(
      'kind: Secret\nmetadata: {name: s}\ndata: {pass: c2VjcmV0}\n---\nkind: ConfigMap\ndata: {a: b}\n',
    );
    expect(out).toContain('pass: "***"');
    expect(out).not.toContain('c2VjcmV0');
    expect(out).toContain('a: b');
  });

  it('commentBody', () => {
    const body = commentBody([
      { app: { env: 'prod', service: 'ms-a' }, diff: '@@ -1 +1 @@\n-image: a:v1\n+image: a:v2' },
      { app: { env: 'dev', service: 'ms-b' }, diff: '' },
    ]);
    expect(body).toContain('| `prod/ms-a` | +1 −1 |');
    expect(body).toContain('sin cambios en los manifiestos');
    expect(body).toContain('```diff');
    expect(commentBody([{ app: { env: 'p', service: 's' }, diff: 'x'.repeat(500) }], 200)).toContain('truncado');
  });
});
