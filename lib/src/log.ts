import * as core from '@actions/core';

const paint = (code: string, tag: string) => (msg: string) => core.info(`\u001b[${code}m[${tag}]\u001b[0m ${msg}`);

export const log = {
  info: paint('36', 'INFO'),
  ok: paint('32', 'OK'),
  skip: paint('90', 'SKIP'),
  warn: paint('33', 'WARN'),
};
