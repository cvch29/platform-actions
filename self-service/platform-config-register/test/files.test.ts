import { describe, expect, it } from 'vitest';

import { applies, configFiles } from '../src/files.js';

describe('applies', () => {
  it('solo dominios con pipeline que carga configuración', () => {
    expect(['backend-ms', 'backend-fun', 'mobile'].every(applies)).toBe(true);
    expect(['backend-api', 'library', 'infra'].some(applies)).toBe(false);
  });
});

describe('configFiles', () => {
  it('genera los tres archivos de la app', () => {
    const f = configFiles('ms-payments');
    expect(Object.keys(f)).toEqual([
      'env-vars/apps/ms-payments.yml',
      'secrets-hv/apps/ms-payments.yml',
      'secrets-kv/apps/ms-payments.yml',
    ]);
    expect(f['secrets-kv/apps/ms-payments.yml']).toContain('prefix: ms-payments');
    expect(f['secrets-hv/apps/ms-payments.yml']).toBe('apiVersion: platform/v1\nsecrets: []\n');
  });

  it('omite el prefix de Key Vault si el nombre no es válido', () => {
    expect(configFiles('app_legacy.v2')['secrets-kv/apps/app_legacy.v2.yml']).toBe(
      'apiVersion: platform/v1\nsecrets: []\n',
    );
  });
});
