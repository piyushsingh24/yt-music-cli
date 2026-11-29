import type { MpvCommandArg } from './protocol.js';

export interface ParsedMpvVersion {
  major: number;
  minor: number;
  patch: number;
}

export function parseMpvVersion(version: string): ParsedMpvVersion | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isFinite)) return null;
  return { major, minor, patch };
}

export function mpvVersionAtLeast(
  version: string,
  minimum: readonly [number, number, number],
): boolean {
  const parsed = parseMpvVersion(version);
  if (!parsed) return false;
  const actual: [number, number, number] = [parsed.major, parsed.minor, parsed.patch];
  for (let i = 0; i < 3; i += 1) {
    const a = actual[i] ?? 0;
    const b = minimum[i] ?? 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

export type LoadFileFlag =
  | 'replace'
  | 'append'
  | 'insert-next'
  | 'insert-at'
  | 'play'
  | 'append-play'
  | 'insert-next-play'
  | 'insert-at-play';

export interface LoadFileOptions {
  flags?: LoadFileFlag | readonly LoadFileFlag[];
  /** Only used by mpv >= 0.38.0; -1 is the safe default when options are set. */
  index?: number;
  options?: Record<string, string | number | boolean> | string | null;
  /** Ask mpv to start playback even if the playlist was idle/empty. */
  forcePlay?: boolean;
}

function serializeOptionValue(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

export function serializeLoadFileOptions(
  options: LoadFileOptions['options'],
): string | null {
  if (!options) return null;
  if (typeof options === 'string') return options.trim().length > 0 ? options : null;
  const entries = Object.entries(options).filter(([, value]) => value !== null);
  if (entries.length === 0) return null;
  return entries
    .map(([key, value]) => `${key}=${serializeOptionValue(value as string | number | boolean)}`)
    .join(',');
}

function normalizeFlags(flags: LoadFileOptions['flags']): string[] {
  if (!flags) return [];
  return typeof flags === 'string' ? [flags] : [...flags];
}

function legacyPlayFlag(flags: readonly string[]): string {
  const base = flags.find((flag) => flag !== 'play') ?? 'replace';
  if (!flags.includes('play')) return base;
  switch (base) {
    case 'append':
      return 'append-play';
    case 'insert-next':
      return 'insert-next-play';
    case 'insert-at':
      return 'insert-at-play';
    case 'replace':
    default:
      return 'replace';
  }
}

export function resolveLoadFileFlags(version: string, options: LoadFileOptions): string {
  const flags = normalizeFlags(options.flags);
  if (flags.length === 0) flags.push('replace');
  if (options.forcePlay && !flags.includes('play')) flags.push('play');

  if (mpvVersionAtLeast(version, [0, 42, 0])) {
    // mpv 0.42+ accepts multiple flags joined by '+', e.g. append+play.
    return flags.join('+');
  }

  // Pre-0.42 only understands a single flag token. Map the combination onto
  // the old forced-playback convenience variants where possible.
  return legacyPlayFlag(flags);
}

/**
 * Builds the `loadfile` command with the version-specific argument layout:
 *
 *   < 0.38.0: loadfile <url> <flags> [<options>]
 *  >= 0.38.0: loadfile <url> <flags> <index> [<options>]
 *
 * The third argument must be -1 whenever per-file options are passed, because
 * 0.38.0 inserted <index> into that position.
 */
export function buildLoadFileCommand(
  version: string,
  url: string,
  options: LoadFileOptions = {},
): MpvCommandArg[] {
  const flags = resolveLoadFileFlags(version, options);
  const optionString = serializeLoadFileOptions(options.options);

  if (mpvVersionAtLeast(version, [0, 38, 0])) {
    if (optionString) {
      const index = options.index ?? -1;
      return ['loadfile', url, flags, index, optionString];
    }
    return ['loadfile', url, flags];
  }

  if (optionString) {
    return ['loadfile', url, flags, optionString];
  }
  return ['loadfile', url, flags];
}
