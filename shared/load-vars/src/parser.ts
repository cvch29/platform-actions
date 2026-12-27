import * as fs from 'fs';

import * as yaml from 'js-yaml';

import { PlatformEnvironmentConfig } from './types';

export function loadConfig(file: string): PlatformEnvironmentConfig {
  return yaml.load(fs.readFileSync(file, 'utf8')) as PlatformEnvironmentConfig;
}
