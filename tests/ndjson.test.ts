import { describe, expect, it } from 'vitest';
import { parseNdjsonText } from '../src/util/ndjson.js';
import { normalizeEntries } from '../src/search/normalize.js';

const withNulls = JSON.stringify({
  id: 'dQw4w9WgXcQ',
  title: 'Track With Nulls',
  _type: 'url',
  duration: 212,
  description: null,
  uploader: null,
  upload_date: null,
  like_count: null,
  comment_count: null,
  view_count: 1234567,
  thumbnails: [{ url: 'small.jpg', width: 120 }, { url: 'large.jpg', width: 720 }],
});

describe('yt-dlp NDJSON parsing', () => {
  it('parses complete lines and reports malformed ones', () => {
    const { values, errors } = parseNdjsonText(
      `${withNulls}\nnot json\n{"id":"bADLINE"}\n`,
    );
    expect(values).toHaveLength(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.line).toBe(2);
  });

  it('normalizes nullable flat-playlist fields without inventing values', () => {
    const { values } = parseNdjsonText(`${withNulls}\n`);
    const tracks = normalizeEntries(values, 'youtube');
    expect(tracks).toHaveLength(1);
    const track = tracks[0];
    expect(track?.id).toBe('dQw4w9WgXcQ');
    expect(track?.description).toBeNull();
    expect(track?.uploader).toBeNull();
    expect(track?.uploadDate).toBeNull();
    expect(track?.likeCount).toBeNull();
    expect(track?.commentCount).toBeNull();
    expect(track?.viewCount).toBe(1_234_567);
    expect(track?.thumbnail).toBe('large.jpg');
    expect(track?.webpageUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('drops channel and playlist entries and de-duplicates videos', () => {
    const channel = JSON.stringify({ id: 'UC12345678901234567890', title: 'A channel' });
    const duplicate = JSON.stringify({ id: 'dQw4w9WgXcQ', title: 'Duplicate' });
    const { values } = parseNdjsonText(`${withNulls}\n${channel}\n${duplicate}\n`);
    expect(normalizeEntries(values, 'youtube')).toHaveLength(1);
  });

  it('honors live status fields', () => {
    const live = JSON.stringify({ id: 'live1234567', title: 'Live', live_status: 'is_live' });
    const { values } = parseNdjsonText(live);
    expect(normalizeEntries(values, 'youtube')[0]?.isLive).toBe(true);
  });
});
