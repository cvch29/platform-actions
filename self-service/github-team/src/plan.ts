export type Change = [user: string, result: string];

export function plan(current: Set<string>, users: string[], op: 'create' | 'add' | 'remove'): Change[] {
  return users.map((u): Change => {
    const has = current.has(u.toLowerCase());
    if (op === 'remove') return [u, has ? 'baja' : 'sin cambios (no estaba)'];
    return [u, has ? 'sin cambios (ya estaba)' : 'alta'];
  });
}
