import * as fs from 'fs';

import * as yaml from 'js-yaml';

import { VaultConfig } from './types';

export function loadConfig(file: string): VaultConfig {
  return yaml.load(fs.readFileSync(file, 'utf8')) as VaultConfig;
}
