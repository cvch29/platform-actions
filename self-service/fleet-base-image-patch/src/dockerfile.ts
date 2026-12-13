const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export type PatchResult = { status: 'patched'; text: string } | { status: 'not-used' } | { status: 'already' };

export function pinDigest(text: string, image: string, digest: string): PatchResult {
  const rx = new RegExp(
    `^([ \\t]*FROM[ \\t]+(?:--platform=\\S+[ \\t]+)?)${escape(image)}(:[\\w][\\w.-]*)?(@sha256:[0-9a-f]{64})?([ \\t]+AS[ \\t]+\\S+)?[ \\t]*$`,
    'gim',
  );
  const hits = [...text.matchAll(rx)];
  if (!hits.length) return { status: 'not-used' };
  if (hits.every((m) => m[3] === `@${digest}`)) return { status: 'already' };
  return {
    status: 'patched',
    text: text.replace(
      rx,
      (_m, from: string, tag?: string, _d?: string, alias?: string) =>
        `${from}${image}${tag ?? ''}@${digest}${alias ?? ''}`,
    ),
  };
}
