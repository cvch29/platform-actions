import type { Ecosystem } from './types.js';

export const go: Ecosystem = {
  id: 'go',
  detect: (p) => p.has('go.mod'),
  configure(ctx) {
    const url = ctx.url('go', ctx.repo('go-repository'));
    ctx.netrc(url);
    ctx.exportVariable('GOPROXY', url);
    return { url, where: 'GOPROXY + ~/.netrc', output: ['go-proxy', url] };
  },
};
