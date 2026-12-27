export type TargetSettings = { target: string; buildSettings: Record<string, string> };

const APP = 'com.apple.product-type.application';

export function parseShowBuildSettings(stdout: string): TargetSettings[] {
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start === -1 || end < start) throw new Error('xcodebuild -showBuildSettings no devolvió JSON');
  const data = JSON.parse(stdout.slice(start, end + 1)) as unknown;
  if (!Array.isArray(data)) throw new Error('Respuesta inesperada de xcodebuild -showBuildSettings');
  return data.filter(
    (d): d is TargetSettings =>
      typeof d === 'object' && d !== null && typeof (d as TargetSettings).buildSettings === 'object',
  );
}

export function selectTarget(entries: TargetSettings[], target: string): TargetSettings {
  if (!entries.length) throw new Error('El scheme no devolvió build settings');
  if (target) {
    const hit = entries.find((e) => e.target === target || e.buildSettings.TARGET_NAME === target);
    if (!hit)
      throw new Error(`El target ${target} no está en el scheme (hay: ${entries.map((e) => e.target).join(', ')})`);
    return hit;
  }
  return entries.find((e) => e.buildSettings.PRODUCT_TYPE === APP) ?? (entries[0] as TargetSettings);
}
