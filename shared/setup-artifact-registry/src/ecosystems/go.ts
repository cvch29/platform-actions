import { DETECT } from '@platform-actions/lib/dependency-config';

import type { Ecosystem } from './types.js';

export const go: Ecosystem = {
  id: 'go',
  detect: DETECT.go,
  configure(ctx) {
    const url = ctx.url('go', ctx.repository);
    ctx.netrc(url);
    ctx.exportVariable('GOPROXY', url);
    return { url, where: 'GOPROXY + ~/.netrc', output: ['go-proxy', url] };
  },
};
