import { join } from 'node:path';

import { DETECT } from '@platform-actions/lib/dependency-config';

import { isHttp } from '../providers.js';
import type { Ecosystem } from './types.js';

export const pip: Ecosystem = {
  id: 'pip',
  detect: DETECT.pip,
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
