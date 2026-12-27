export function upsertProps(text: string, values: Record<string, string>): string {
  const keys = Object.keys(values);
  const kept = text
    .split(/\r?\n/)
    .filter((l) => !keys.some((k) => l.trimStart().startsWith(`${k}=`)))
    .join('\n')
    .replace(/\n+$/, '');
  const added = Object.entries(values)
    .map(([k, v]) => `${k}=${v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '')}`)
    .join('\n');
  return `${kept ? `${kept}\n` : ''}${added}\n`;
}

export function removeProps(text: string, keys: string[]): string {
  const out = text
    .split(/\r?\n/)
    .filter((l) => !keys.some((k) => l.trimStart().startsWith(`${k}=`)))
    .join('\n')
    .replace(/\n+$/, '');
  return out ? `${out}\n` : '';
}
