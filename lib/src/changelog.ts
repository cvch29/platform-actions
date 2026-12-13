const VERSION_HEADER = /^## \[(\d+\.\d+\.\d+)\]/;

const lines = (text: string) => text.split('\n');

export function topVersion(text: string): string | null {
  for (const l of lines(text)) {
    const m = VERSION_HEADER.exec(l);
    if (m) return m[1]!;
  }
  return null;
}

export function notesFor(text: string, version: string): string {
  const out: string[] = [];
  let inside = false;
  for (const l of lines(text)) {
    if (l.startsWith(`## [${version}]`)) {
      inside = true;
      continue;
    }
    if (inside && l.startsWith('## [')) break;
    if (inside) out.push(l);
  }
  return out.join('\n').trim();
}

export function unreleasedHasEntries(text: string): boolean {
  let inside = false;
  for (const l of lines(text)) {
    if (l.startsWith('## [Unreleased]')) {
      inside = true;
      continue;
    }
    if (inside && l.startsWith('## [')) break;
    if (inside && /^[-*] /.test(l)) return true;
  }
  return false;
}

export function cutUnreleased(text: string, version: string, date: string): string {
  const src = lines(text);
  const i = src.findIndex((l) => l.startsWith('## [Unreleased]'));
  if (i < 0) throw new Error('CHANGELOG sin sección ## [Unreleased]');
  let j = i + 1;
  while (j < src.length && src[j]!.trim() === '') j++;
  return [...src.slice(0, i + 1), '', `## [${version}] - ${date}`, '', ...src.slice(j)].join('\n');
}

export function insertEmptySection(text: string, version: string, date: string, body: string[] = []): string {
  const src = lines(text);
  const i = src.findIndex((l) => /^## \[\d/.test(l));
  const block = [`## [${version}] - ${date}`, '', ...(body.length ? [...body, ''] : [])];
  if (i < 0) return [...src, '', ...block].join('\n');
  return [...src.slice(0, i), ...block, ...src.slice(i)].join('\n');
}

export function addFixed(text: string, version: string, entries: string[]): string | null {
  const src = lines(text);
  const start = src.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return null;
  let end = src.findIndex((l, k) => k > start && l.startsWith('## ['));
  if (end < 0) end = src.length;
  const fixed = src.findIndex((l, k) => k > start && k < end && l.startsWith('### Fixed'));
  if (fixed >= 0) return [...src.slice(0, fixed + 1), ...entries, ...src.slice(fixed + 1)].join('\n');
  let at = end;
  while (at > start + 1 && src[at - 1]!.trim() === '') at--;
  const block = ['', '### Fixed', ...entries, ...(end < src.length ? [''] : [])];
  return [...src.slice(0, at), ...block, ...src.slice(end)].join('\n');
}

export function addedEntries(diff: string): string[] {
  return lines(diff).flatMap((l) => (/^\+[-*] /.test(l) ? [l.slice(1)] : []));
}
