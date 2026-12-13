import { describe, expect, it } from 'vitest';

import { buildCard, parsePairs } from '../src/card.js';

describe('notify-teams', () => {
  it('parsePairs', () => {
    expect(parsePairs('Servicio: ms-orders\nVersión: v1.2.0\n\nsin separador\nURL: https://x:8080', ':')).toEqual([
      ['Servicio', 'ms-orders'],
      ['Versión', 'v1.2.0'],
      ['URL', 'https://x:8080'],
    ]);
    expect(parsePairs('Release|https://github.com/o/r/releases/tag/v1', '|')).toEqual([
      ['Release', 'https://github.com/o/r/releases/tag/v1'],
    ]);
  });

  it('tarjeta adaptativa con envoltorio de mensaje', () => {
    const card = buildCard({
      title: 'Deploy prod',
      status: 'failure',
      facts: [['Servicio', 'ms-orders']],
      links: [['Run', 'https://x']],
      mentions: ['ana@corp.com'],
    }) as {
      type: string;
      attachments: {
        contentType: string;
        content: { body: { text?: string; color?: string }[]; actions: unknown[]; msteams: { entities: unknown[] } };
      }[];
    };
    expect(card.type).toBe('message');
    const a = card.attachments[0]!;
    expect(a.contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(a.content.body[0]).toMatchObject({ text: '❌ Deploy prod', color: 'Attention' });
    expect(a.content.actions).toHaveLength(1);
    expect(a.content.msteams.entities).toHaveLength(1);
  });
});
