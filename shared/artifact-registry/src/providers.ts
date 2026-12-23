export const PROVIDERS = ['nexus', 'jfrog', 'azure-artifacts'] as const;
export type Provider = (typeof PROVIDERS)[number];
export type Kind = 'maven' | 'npm' | 'pip' | 'go' | 'spm';

const URL_RX = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~-]+)*\/?$/;
const HTTP_RX = /^http:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~-]+)*\/?$/;
const AZURE_RX =
  /^https:\/\/(pkgs\.dev\.azure\.com\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._ %-]+)?|[A-Za-z0-9-]+\.pkgs\.visualstudio\.com(\/[A-Za-z0-9._ %-]+)?)\/?$/;
const REPO_RX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function checkUrl(provider: Provider, url: string, allowHttp = false): string {
  const http = allowHttp && provider !== 'azure-artifacts' && HTTP_RX.test(url);
  if (!http && !URL_RX.test(url))
    throw new Error(
      HTTP_RX.test(url)
        ? `url es http y allow-http llegó en false: crea la variable ARTIFACT_ALLOW_HTTP=true o usa https: ${url}`
        : `url debe ser https sin credenciales ni query: ${url}`,
    );
  if (provider === 'azure-artifacts' && !AZURE_RX.test(url))
    throw new Error('azure-artifacts: url debe ser https://pkgs.dev.azure.com/<org>[/<proyecto>]');
  return url.replace(/\/+$/, '');
}

export function checkRepo(name: string, value: string): string {
  if (!REPO_RX.test(value.replaceAll(TYPE_TOKEN, 'type'))) throw new Error(`${name} inválido: ${value || '(vacío)'}`);
  return value;
}

const TYPE_TOKEN = '{type}';
const TYPE_NAMES: Record<Kind, string> = { maven: 'maven', npm: 'npm', pip: 'pypi', go: 'go', spm: 'swift' };

export const isHttp = (url: string): boolean => url.startsWith('http://');

export function repoFor(repository: string, kind: Kind): string {
  return repository.replaceAll(TYPE_TOKEN, TYPE_NAMES[kind]);
}

const UNSUPPORTED = (provider: Provider, kind: Kind) =>
  new Error(`${provider} no soporta ${kind}: quítalo de technology o usa otro proveedor`);

const URLS: Record<Provider, (base: string, repo: string) => Partial<Record<Kind, string>>> = {
  nexus: (b, r) => ({
    maven: `${b}/repository/${r}/`,
    npm: `${b}/repository/${r}/`,
    pip: `${b}/repository/${r}/simple/`,
    go: `${b}/repository/${r}`,
  }),
  jfrog: (b, r) => ({
    maven: `${b}/${r}/`,
    npm: `${b}/api/npm/${r}/`,
    pip: `${b}/api/pypi/${r}/simple/`,
    go: `${b}/api/go/${r}`,
    spm: `${b}/api/swift/${r}`,
  }),
  'azure-artifacts': (b, r) => ({
    maven: `${b}/_packaging/${r}/maven/v1`,
    npm: `${b}/_packaging/${r}/npm/registry/`,
    pip: `${b}/_packaging/${r}/pypi/simple/`,
  }),
};

const ECOSYSTEM_KIND: Record<string, Kind> = {
  maven: 'maven',
  gradle: 'maven',
  npm: 'npm',
  pip: 'pip',
  go: 'go',
  spm: 'spm',
};

export function supports(provider: Provider, ecosystem: string): boolean {
  const kind = ECOSYSTEM_KIND[ecosystem];
  return !!kind && !!URLS[provider]('', '')[kind];
}

export function repoUrl(provider: Provider, base: string, kind: Kind, repo: string): string {
  const url = URLS[provider](base, repo)[kind];
  if (!url) throw UNSUPPORTED(provider, kind);
  return url;
}

export function mergeNetrc(current: string, host: string, username: string, password: string): string {
  const blocks = current
    .split(/(?=^\s*machine\s)/m)
    .map((b) => b.trim())
    .filter((b) => b && !new RegExp(`^machine\\s+${host.replace(/\./g, '\\.')}(\\s|$)`).test(b));
  blocks.push(`machine ${host}\n  login ${username}\n  password ${password}`);
  return blocks.join('\n') + '\n';
}

export function secretsToMask(username: string, password: string): string[] {
  return [
    password,
    Buffer.from(password).toString('base64'),
    Buffer.from(`${username}:${password}`).toString('base64'),
  ].filter((v) => v.length >= 4);
}
