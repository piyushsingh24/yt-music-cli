import type { SourceKind } from '../types.js';

export function sourceLabel(source: SourceKind): string {
  return source === 'youtube-music' ? 'YT Music' : 'YouTube';
}
