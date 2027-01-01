import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { renderGoldenPath, serviceOf } from '../src/golden-path.js';

describe('golden path', () => {
  it('servicio sin el prefijo del dominio', () => {
    expect(serviceOf('ms-payments')).toBe('payments');
    expect(serviceOf('ncd-mic-pagos')).toBe('pagos');
    expect(serviceOf('app-cash-ios')).toBe('cash-ios');
  });

  it('reemplaza placeholders y conserva rutas', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gp-'));
    mkdirSync(join(dir, '.github/workflows'), { recursive: true });
    writeFileSync(join(dir, '.github/workflows/workflow-dev.yml'), 'namespace: __SERVICE__\n');
    writeFileSync(join(dir, 'README.md'), '# __REPO__\n');
    expect(renderGoldenPath(dir, { REPO: 'ms-payments', SERVICE: 'payments' })).toEqual({
      '.github/workflows/workflow-dev.yml': 'namespace: payments\n',
      'README.md': '# ms-payments\n',
    });
  });

  it('falla si queda un placeholder sin valor', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gp-'));
    writeFileSync(join(dir, 'README.md'), '__ORG__\n');
    expect(() => renderGoldenPath(dir, {})).toThrow('placeholder sin valor __ORG__');
  });
});
