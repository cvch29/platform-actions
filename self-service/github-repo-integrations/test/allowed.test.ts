import { describe, expect, it } from 'vitest';

import { parseChanges } from '../src/allowed.js';

describe('github-repo-integrations', () => {
  it('acepta las permitidas y el borrado', () => {
    const c = parseChanges('DAST_ENGINE=zap; JIRA_PROJECT_KEYS=PAY,ORD\nJIRA_TRANSITION_QA=');
    expect([...c]).toEqual([
      ['DAST_ENGINE', 'zap'],
      ['JIRA_PROJECT_KEYS', 'PAY,ORD'],
      ['JIRA_TRANSITION_QA', ''],
    ]);
  });

  it('rechaza URLs, controles y propiedades heredadas', () => {
    for (const n of ['FORTIFY_SSC_URL', 'JIRA_BASE_URL', 'IVANTI_WAIT_APPROVAL', 'DEPLOY_FREEZE', 'constructor'])
      expect(() => parseChanges(`${n}=https://x`)).toThrow('no está permitida');
    expect(() => parseChanges('DAST_ENGINE=otro')).toThrow('inválido');
    expect(() => parseChanges('')).toThrow('No hay cambios');
  });
});
