export type Version = [number, number, number];

export function parse(v: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [+m[1]!, +m[2]!, +m[3]!] : null;
}

export function compare(a: string, b: string): number {
  const x = parse(a),
    y = parse(b);
  if (!x || !y) throw new Error(`versión inválida: ${x ? b : a}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

export function highest(values: Iterable<string>): string | null {
  let best: string | null = null;
  for (const v of values) if (parse(v) && (best === null || compare(v, best) > 0)) best = v;
  return best;
}

export function nextPatch(v: string): string {
  const [a, b, c] = parse(v)!;
  return `${a}.${b}.${c + 1}`;
}

export function bump(last: string, messages: string): string {
  const [a, b, c] = parse(last)!;
  if (/^[a-z]+(\([^)]*\))?!: |^BREAKING[ -]CHANGE/m.test(messages)) return `${a + 1}.0.0`;
  if (/^feat(\([^)]*\))?: /m.test(messages)) return `${a}.${b + 1}.0`;
  return `${a}.${b}.${c + 1}`;
}
