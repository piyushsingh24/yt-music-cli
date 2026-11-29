import type { AppConfig, MusicSearchMode } from './types.js';
import { resolveBinDir } from './binaries/paths.js';

export interface ConfigOverrides {
  binDir?: string;
  allowBootstrap?: boolean;
  cookiesFromBrowser?: string | null;
  musicSearchMode?: MusicSearchMode;
  remoteComponents?: string | null;
  searchLimit?: number;
  audioOnly?: boolean;
  verbose?: boolean;
}

function parseMusicMode(value: string | undefined): MusicSearchMode | null {
  if (value === 'url' || value === 'prefix' || value === 'auto') return value;
  return null;
}

export function createConfig(overrides: ConfigOverrides = {}): AppConfig {
  const limit = overrides.searchLimit ?? 10;
  return {
    binDir: resolveBinDir(overrides.binDir),
    allowBootstrap: overrides.allowBootstrap ?? true,
    cookiesFromBrowser: overrides.cookiesFromBrowser ?? process.env.YTM_COOKIES_FROM_BROWSER ?? null,
    musicSearchMode:
      overrides.musicSearchMode ??
      parseMusicMode(process.env.YTM_MUSIC_SEARCH_MODE) ??
      'url',
    remoteComponents: overrides.remoteComponents ?? process.env.YTM_REMOTE_COMPONENTS ?? null,
    searchLimit: Math.max(1, Math.min(50, Math.floor(limit))),
    audioOnly: overrides.audioOnly ?? true,
    verbose: overrides.verbose ?? false,
  };
}
