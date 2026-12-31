import * as core from '@actions/core';
import { describe, expect, it, vi } from 'vitest';

import { log } from '../src/log.js';

vi.mock('@actions/core', () => ({ info: vi.fn() }));

describe('log', () => {
  it('escribe en el log con prefijo y color, sin anotaciones', () => {
    log.info('hola');
    log.warn('cuidado');
    expect(core.info).toHaveBeenNthCalledWith(1, '\u001b[36m[INFO]\u001b[0m hola');
    expect(core.info).toHaveBeenNthCalledWith(2, '\u001b[33m[WARN]\u001b[0m cuidado');
  });
});
