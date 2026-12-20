export const DECOMMISSIONED = 'decommissioned';

export function withDecommissioned(topics: string[]): string[] {
  return topics.includes(DECOMMISSIONED) ? topics : [...topics, DECOMMISSIONED];
}
