import { go } from './go.js';
import { gradle } from './gradle.js';
import { maven } from './maven.js';
import { npm } from './npm.js';
import { pip } from './pip.js';
import { spm } from './spm.js';
import type { Ecosystem } from './types.js';

export const ECOSYSTEMS: readonly Ecosystem[] = [maven, gradle, npm, pip, go, spm];
export const ECOSYSTEM_IDS = ECOSYSTEMS.map((e) => e.id);

export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'build',
  '.build',
  '.gradle',
  'vendor',
  '.venv',
  'venv',
  'Pods',
  'DerivedData',
  '.platform-config',
  '.platform-charts',
  '.platform-gitops-aks',
]);
