import type { RawSearchEntry, SourceKind, Track } from '../types.js';

function asString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 'true';
}

function pickThumbnail(entry: RawSearchEntry): string | null {
  const direct = asString(entry.thumbnail);
  if (direct) return direct;
  if (Array.isArray(entry.thumbnails)) {
    let best: { url: string; width: number } | null = null;
    for (const candidate of entry.thumbnails) {
      if (!candidate || typeof candidate !== 'object') continue;
      const record = candidate as Record<string, unknown>;
      const url = asString(record.url);
      if (!url) continue;
      const width = asNumber(record.width) ?? 0;
      if (!best || width > best.width) best = { url, width };
    }
    if (best) return best.url;
  }
  return null;
}

export function canonicalWatchUrl(id: string, source: SourceKind): string {
  if (source === 'youtube-music') return `https://music.youtube.com/watch?v=${id}`;
  return `https://www.youtube.com/watch?v=${id}`;
}

function resolveUrl(entry: RawSearchEntry, id: string, source: SourceKind): string {
  for (const candidate of [entry.webpage_url, entry.url, entry.original_url]) {
    const value = asString(candidate);
    if (!value) continue;
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return `https:${value}`;
    if (/^[\w.-]+\.[a-z]{2,}\//i.test(value)) return `https://${value}`;
    if (/^[A-Za-z0-9_-]{11}$/.test(value)) return canonicalWatchUrl(value, source);
  }
  return canonicalWatchUrl(id, source);
}

export function normalizeEntry(raw: unknown, source: SourceKind): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as RawSearchEntry;
  const id = asString(entry.id);
  if (!id) return null;
  // Flat searches can also return channels/playlists. Keep only video ids.
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;

  const liveStatus = asString(entry.live_status);
  const isLive = asBoolean(entry.is_live) || liveStatus === 'is_live' || liveStatus === 'is_upcoming';
  const webpageUrl = resolveUrl(entry, id, source);

  return {
    id,
    title: asString(entry.title) ?? 'Untitled',
    url: webpageUrl,
    webpageUrl,
    duration: asNumber(entry.duration),
    uploader: asString(entry.uploader),
    channel: asString(entry.channel),
    description: asString(entry.description),
    uploadDate: asString(entry.upload_date),
    viewCount: asNumber(entry.view_count),
    likeCount: asNumber(entry.like_count),
    commentCount: asNumber(entry.comment_count),
    thumbnail: pickThumbnail(entry),
    source,
    isLive,
  };
}

export function normalizeEntries(raws: readonly unknown[], source: SourceKind): Track[] {
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const raw of raws) {
    const track = normalizeEntry(raw, source);
    if (!track) continue;
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
  }
  return tracks;
}
