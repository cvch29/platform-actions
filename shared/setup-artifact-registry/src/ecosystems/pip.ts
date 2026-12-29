import { join } from 'node:path';

import { isHttp } from '../providers.js';
import { filterLines, type Cleaned, type Ecosystem } from './types.js';

const PIP_LINE = /^\s*(-i|--index-url|--extra-index-url|--trusted-host|-f|--find-links)(\s|=|$)/;

export function cleanRequirements(text: string): Cleaned {
  return filterLines(text, PIP_LINE, (m) => m[1]!);
}

export const pip: Ecosystem = {
  id: 'pip',
  detect: (p) => ['requirements.txt', 'pyproject.toml', 'setup.py'].some((f) => p.has(f)),
  enforce(_file, name) {
    if (name === 'pip.conf' || name === 'pip.ini') return { remove: 'configuración de pip eliminada' };
    if (/^(requirements|constraints).*\.txt$/.test(name)) return { clean: cleanRequirements };
    return undefined;
  },
  configure(ctx) {
    const url = ctx.url('pip', ctx.repository);
    const trusted = isHttp(url) ? new URL(url).hostname : '';
    ctx.write(
      join(ctx.home, '.config', 'pip', 'pip.conf'),
      `[global]\nindex-url = ${url}\n${trusted ? `trusted-host = ${trusted}\n` : ''}`,
    );
    ctx.netrc(url);
    ctx.exportVariable('PIP_INDEX_URL', url);
    if (trusted) ctx.exportVariable('PIP_TRUSTED_HOST', trusted);
    return { url, where: 'pip.conf + ~/.netrc', output: ['pip-index-url', url] };
  },
};
