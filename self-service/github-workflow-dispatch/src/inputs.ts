interface InputDef {
  required?: boolean;
  default?: unknown;
  type?: string;
  options?: unknown[];
}

export function validateDispatchInputs(doc: unknown, sent: Record<string, string>): string[] {
  const wf = (doc ?? {}) as Record<string, unknown>;
  let on = wf.on ?? wf.true;
  if (typeof on === 'string') on = { [on]: null };
  else if (Array.isArray(on)) on = Object.fromEntries(on.map((k) => [k, null]));
  if (typeof on !== 'object' || on === null || !('workflow_dispatch' in on))
    return ['El workflow no tiene el trigger workflow_dispatch'];
  const declared = ((on as Record<string, { inputs?: Record<string, InputDef | null> } | null>).workflow_dispatch
    ?.inputs ?? {}) as Record<string, InputDef | null>;

  const unknown = Object.keys(sent)
    .filter((k) => !(k in declared))
    .sort();
  const missing = Object.entries(declared)
    .filter(([k, v]) => v?.required && !('default' in (v ?? {})) && !(k in sent))
    .map(([k]) => k)
    .sort();
  const bad: string[] = [];
  for (const [k, v] of Object.entries(sent)) {
    const d = declared[k] ?? {};
    const options = (d.options ?? []).map(String);
    if (d.type === 'choice' && !options.includes(v)) bad.push(`${k}=${v} (opciones: ${options.join(', ')})`);
    if (d.type === 'boolean' && v !== 'true' && v !== 'false') bad.push(`${k}=${v} (true|false)`);
  }
  const out: string[] = [];
  if (unknown.length) out.push(`inputs no declarados en el workflow: ${unknown.join(', ')}`);
  if (missing.length) out.push(`faltan inputs obligatorios: ${missing.join(', ')}`);
  if (bad.length) out.push(`valores inválidos: ${bad.join(', ')}`);
  if (out.length)
    out.push(
      `Inputs del workflow: ${
        Object.entries(declared)
          .map(([k, v]) => `${k}${v?.required ? '*' : ''}`)
          .join(', ') || 'ninguno'
      }`,
    );
  return out;
}
