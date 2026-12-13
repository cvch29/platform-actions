export function parseMapping(text: string): [key: string, secret: string][] {
  const out: [string, string][] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Z][A-Z0-9_]{0,99})\s*=\s*([0-9A-Za-z-]{1,127})$/.exec(line);
    if (!m) throw new Error(`línea inválida: "${line}" (formato CLAVE=nombre-del-secreto)`);
    if (out.some(([k]) => k === m[1])) throw new Error(`clave repetida: ${m[1]}`);
    out.push([m[1]!, m[2]!]);
  }
  if (!out.length) throw new Error('secrets no declara ningún secreto');
  return out;
}

export function masks(value: string): string[] {
  const lines = value.split(/\r?\n/).filter((l) => l.trim().length >= 4);
  return [...new Set([value, JSON.stringify(value).slice(1, -1), ...lines])].filter(Boolean);
}
