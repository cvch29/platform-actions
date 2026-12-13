import { describe, expect, it } from 'vitest';

import { pinDigest } from '../src/dockerfile.js';

const IMG = 'acr.example.io/base/java';
const D1 = `sha256:${'a'.repeat(64)}`,
  D2 = `sha256:${'b'.repeat(64)}`;

describe('pinDigest', () => {
  it('fija el digest conservando --platform, tag y alias', () => {
    const r = pinDigest(`FROM --platform=linux/amd64 ${IMG}:21@${D1} AS build\nRUN x\nFROM ${IMG}:21\n`, IMG, D2);
    expect(r.status).toBe('patched');
    if (r.status === 'patched')
      expect(r.text).toBe(`FROM --platform=linux/amd64 ${IMG}:21@${D2} AS build\nRUN x\nFROM ${IMG}:21@${D2}\n`);
  });
  it('already / not-used', () => {
    expect(pinDigest(`FROM ${IMG}@${D2}`, IMG, D2).status).toBe('already');
    expect(pinDigest(`FROM ${IMG}-slim:21`, IMG, D2).status).toBe('not-used');
  });
});
