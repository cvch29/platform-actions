import * as core from '@actions/core';

export class ActionError extends Error {}

export function fail(message: string): never {
  throw new ActionError(message);
}

export function run(main: () => Promise<void>): void {
  main().catch((e: unknown) => {
    if (e instanceof ActionError) core.setFailed(e.message);
    else core.setFailed(e instanceof Error ? (e.stack ?? e.message) : String(e));
  });
}

export function workflowRepo(): string {
  const r = process.env.GITHUB_REPOSITORY;
  if (!r) fail('Falta GITHUB_REPOSITORY');
  return r;
}

export function runUrl(): string {
  return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
