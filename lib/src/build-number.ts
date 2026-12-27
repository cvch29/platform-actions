export const MAX_BUILD = 2_100_000_000;

export function changelogBase(text: string): number {
  const m = /^## \[(\d+)\] versionCode\b/m.exec(text);
  return m ? Number(m[1]) : 0;
}

export function lastReserved(refs: readonly string[]): number {
  let max = 0;
  for (const r of refs) {
    const m = /^refs\/tags\/build\/(\d+)$/.exec(r);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

const PLAY = { qa: 'Google Play · internal', prod: 'Google Play · production (rollout escalonado)' } as const;
const APPLE = { qa: 'TestFlight', prod: 'TestFlight → App Store (phased release)' } as const;

export function destinations(workflow: string, stack: string): string[] {
  const android = stack === 'android' || stack === 'react-native';
  const ios = stack === 'ios' || stack === 'react-native';
  const out: string[] = [];
  if (workflow === 'feat') {
    if (android) out.push('Firebase App Distribution (Android)');
    if (ios) out.push('TestFlight (iOS)');
  } else if (workflow === 'dev') {
    out.push('Firebase App Distribution');
  } else if (workflow === 'qa' || workflow === 'prod') {
    if (android) out.push(PLAY[workflow]);
    if (ios) out.push(APPLE[workflow]);
    if (workflow === 'qa') out.push('Firebase App Distribution', 'Kobiton (E2E)');
  }
  return out;
}

export function olderThan(refs: readonly string[], build: number): number[] {
  const out: number[] = [];
  for (const r of refs) {
    const m = /^refs\/tags\/build\/(\d+)$/.exec(r);
    if (m && Number(m[1]) < build) out.push(Number(m[1]));
  }
  return out.sort((a, b) => a - b);
}

export function nextBuild(refs: readonly string[], base: number): number {
  return Math.max(lastReserved(refs), base) + 1;
}
