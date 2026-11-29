import type { SourceKind, Track } from '../types.js';
import { isUrlLike, isYouTubeVideoId } from '../search/args.js';
import { canonicalWatchUrl } from '../search/normalize.js';
import type { SearchProvider } from '../search/SearchProvider.js';
import { SearchError } from '../util/errors.js';

export function extractVideoId(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.hostname === 'youtu.be' || url.hostname === 'www.youtu.be') {
      const first = url.pathname.split('/').filter(Boolean)[0];
      return first ?? null;
    }
    const v = url.searchParams.get('v');
    if (v) return v;
    const segments = url.pathname.split('/').filter(Boolean);
    for (const prefix of ['shorts', 'live', 'embed']) {
      const position = segments.indexOf(prefix);
      const candidate = position >= 0 ? segments[position + 1] : undefined;
      if (candidate) return candidate;
    }
  } catch {
    // Bare id or non-URL input.
  }
  return isYouTubeVideoId(value) ? value : null;
}

export async function resolveTrack(
  search: SearchProvider,
  target: string,
  source: SourceKind,
  limit = 1,
): Promise<Track> {
  const trimmed = target.trim();
  const direct = isUrlLike(trimmed) || isYouTubeVideoId(trimmed);

  if (direct) {
    try {
      const result = await search.search({
        query: trimmed,
        limit: 1,
        source,
        single: true,
      });
      const first = result.tracks[0];
      if (first) return first;
    } catch {
      // A synthetic track still lets mpv attempt the URL directly.
    }

    const id = extractVideoId(trimmed) ?? trimmed;
    const url = isUrlLike(trimmed) ? trimmed : canonicalWatchUrl(trimmed, source);
    return {
      id,
      title: trimmed,
      url,
      webpageUrl: url,
      duration: null,
      uploader: null,
      channel: null,
      description: null,
      uploadDate: null,
      viewCount: null,
      likeCount: null,
      commentCount: null,
      thumbnail: null,
      source,
      isLive: false,
    };
  }

  const result = await search.search({ query: trimmed, limit, source });
  const first = result.tracks[0];
  if (!first) throw new SearchError(`No results found for "${trimmed}".`);
  return first;
}
