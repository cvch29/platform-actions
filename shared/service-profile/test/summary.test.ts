import { describe, expect, it } from 'vitest';

import { serviceProfile } from '@platform-actions/lib/framework';

import { summaryRows } from '../src/summary.js';

describe('summaryRows', () => {
  it('muestra el perfil con rutas escapadas y — en lo vacío', () => {
    const p = serviceProfile('nodejs', { read: (f) => (f === 'package.json' ? '{}' : undefined) });
    const rows = Object.fromEntries(summaryRows(p).map(([k, v]) => [k, v]));
    expect(rows.Framework).toBe('Node.js');
    expect(rows.Readiness).toBe('<code>/health/readiness</code>');
    expect(rows['OpenAPI publicado']).toBe('—');
  });
});
