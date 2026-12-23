export const NAME_RX = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
export const VERSION_RX = /^\d+\.\d+\.\d+(-(dev|rc)\.\d+)?$/;
export const TARGET_RX = /^\d{2}\.\d(\.\d)?$/;
export const CHECKSUM_RX = /^[0-9a-f]{64}$/;
export const URL_RX = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~%-]+)+\.zip$/;

export interface Binary {
  name: string;
  version: string;
  url: string;
  checksum: string;
  deploymentTarget: string;
}

export interface Metadata {
  summary: string;
  homepage: string;
  owner: string;
}

export function validate(b: Binary): Binary {
  if (!NAME_RX.test(b.name)) throw new Error(`name inválido (nombre del módulo Swift): ${b.name}`);
  if (!VERSION_RX.test(b.version)) throw new Error(`version debe ser X.Y.Z, X.Y.Z-dev.N o X.Y.Z-rc.N: ${b.version}`);
  if (!URL_RX.test(b.url)) throw new Error(`url debe ser http(s) a un .zip, sin credenciales ni query: ${b.url}`);
  if (!CHECKSUM_RX.test(b.checksum)) throw new Error('checksum debe ser el SHA-256 del zip en hexadecimal');
  if (!TARGET_RX.test(b.deploymentTarget)) throw new Error(`deployment-target inválido: ${b.deploymentTarget}`);
  return b;
}

export const podspecPath = (b: Binary): string => `Specs/${b.name}/${b.version}/${b.name}.podspec.json`;

export function podspec(b: Binary, m: Metadata): string {
  const spec = {
    name: b.name,
    version: b.version,
    summary: m.summary || `${b.name} (librería iOS de ${m.owner})`,
    homepage: m.homepage,
    license: { type: 'Proprietary', text: `Uso interno de ${m.owner}.` },
    authors: m.owner,
    platforms: { ios: b.deploymentTarget },
    source: { http: b.url, sha256: b.checksum },
    vendored_frameworks: `${b.name}.xcframework`,
  };
  return `${JSON.stringify(spec, null, 2)}\n`;
}

export const spmSupported = (url: string): boolean => url.startsWith('https://');

export function packageSwift(b: Binary): string {
  return `// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "${b.name}",
    platforms: [.iOS("${b.deploymentTarget}")],
    products: [.library(name: "${b.name}", targets: ["${b.name}"])],
    targets: [.binaryTarget(name: "${b.name}", url: "${b.url}", checksum: "${b.checksum}")]
)
`;
}
