export const DOMINIOS = ['backend-ms', 'backend-fun', 'mobile'] as const;

const KV_PREFIX = /^[0-9A-Za-z]+(-{1,2}[0-9A-Za-z]+)*$/;

export function applies(dominio: string): boolean {
  return (DOMINIOS as readonly string[]).includes(dominio);
}

export function configFiles(repository: string): Record<string, string> {
  const kv = KV_PREFIX.test(repository) ? `keyvault:\n  prefix: ${repository}\n` : '';
  return {
    [`env-vars/apps/${repository}.yml`]:
      'apiVersion: platform/v1\ndefaults: {}\nenvironments:\n  desarrollo: {}\n  calidad: {}\n  produccion: {}\n',
    [`secrets-hv/apps/${repository}.yml`]: 'apiVersion: platform/v1\nsecrets: []\n',
    [`secrets-kv/apps/${repository}.yml`]: `apiVersion: platform/v1\n${kv}secrets: []\n`,
  };
}
