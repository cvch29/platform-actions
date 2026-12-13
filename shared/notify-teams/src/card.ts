export type Status = 'success' | 'failure' | 'warning' | 'info';

export interface CardInput {
  title: string;
  status: Status;
  message?: string;
  facts?: [string, string][];
  links?: [string, string][];
  mentions?: string[];
}

const STYLE: Record<Status, { icon: string; color: string }> = {
  success: { icon: '✅', color: 'Good' },
  failure: { icon: '❌', color: 'Attention' },
  warning: { icon: '⚠️', color: 'Warning' },
  info: { icon: 'ℹ️', color: 'Accent' },
};

export function parsePairs(text: string, sep: ':' | '|'): [string, string][] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes(sep))
    .map((l) => {
      const i = l.indexOf(sep);
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()] as [string, string];
    })
    .filter(([k, v]) => k && v);
}

export function buildCard(c: CardInput): object {
  const s = STYLE[c.status];
  const mentions = c.mentions ?? [];
  const body: object[] = [
    { type: 'TextBlock', text: `${s.icon} ${c.title}`, weight: 'Bolder', size: 'Medium', color: s.color, wrap: true },
  ];
  if (mentions.length)
    body.push({ type: 'TextBlock', text: mentions.map((m) => `<at>${m}</at>`).join(' '), wrap: true });
  if (c.message) body.push({ type: 'TextBlock', text: c.message, wrap: true });
  if (c.facts?.length) body.push({ type: 'FactSet', facts: c.facts.map(([title, value]) => ({ title, value })) });
  const content: Record<string, unknown> = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.4',
    body,
    actions: (c.links ?? []).map(([title, url]) => ({ type: 'Action.OpenUrl', title, url })),
  };
  if (mentions.length)
    content.msteams = {
      width: 'Full',
      entities: mentions.map((m) => ({ type: 'mention', text: `<at>${m}</at>`, mentioned: { id: m, name: m } })),
    };
  else content.msteams = { width: 'Full' };
  return {
    type: 'message',
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content }],
  };
}
