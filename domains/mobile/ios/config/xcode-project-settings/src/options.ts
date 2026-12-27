import { APPLE_RX } from '@platform-actions/lib/apple';

export function parseOptions(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([^=[\s]+(?:\[[^\]]*\])*)\s*=(.*)$/.exec(line);
    if (!m) throw new Error(`Opción sin formato CLAVE=VALOR: ${line}`);
    const key = m[1] ?? '';
    if (!APPLE_RX.buildSetting.test(key)) throw new Error(`Build setting inválido: ${key}`);
    if (key in out) throw new Error(`Build setting repetido: ${key}`);
    out[key] = (m[2] ?? '').trim();
  }
  if (!Object.keys(out).length) throw new Error('options está vacío');
  return out;
}

export const RUBY = `
require "json"
begin
  require "xcodeproj"
rescue LoadError
  warn "Falta la gem xcodeproj (viene con CocoaPods): gem install xcodeproj"
  exit 2
end
Encoding.default_external = Encoding::UTF_8
req = JSON.parse(File.read(ARGV[0]))
project = Xcodeproj::Project.open(req["project"])
target = project.targets.find { |t| t.name == req["target"] }
abort "No existe el target #{req["target"]} (hay: #{project.targets.map(&:name).join(", ")})" if target.nil?
config = target.build_configurations.find { |c| c.name == req["configuration"] }
abort "El target #{req["target"]} no tiene la configuración #{req["configuration"]} (hay: #{target.build_configurations.map(&:name).join(", ")})" if config.nil?
req["options"].each do |key, value|
  puts "#{key} = #{value}"
  config.build_settings[key] = value
end
project.save
`;
