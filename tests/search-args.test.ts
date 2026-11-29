import { describe, expect, it } from 'vitest';
import {
  buildSearchArgs,
  diagnoseYtDlpFailure,
  musicSearchUrl,
} from '../src/search/args.js';
import { sortTracks } from '../src/search/sort.js';
import type { Track } from '../src/types.js';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 'aaaaaaaaaaa',
    title: 'A',
    url: 'u',
    webpageUrl: 'u',
    duration: 200,
    uploader: null,
    channel: null,
    description: null,
    uploadDate: null,
    viewCount: null,
    likeCount: null,
    commentCount: null,
    thumbnail: null,
    source: 'youtube',
    isLive: false,
    ...overrides,
  };
}

describe('yt-dlp argument construction', () => {
  it('uses the documented fast-search flags', () => {
    const args = buildSearchArgs({
      target: 'ytsearch10:hello',
      fetchLimit: 10,
      jsRuntimeArgs: ['--js-runtimes', 'deno:C:/deno.exe'],
    });
    expect(args).toContain('--dump-json');
    expect(args).toContain('--flat-playlist');
    expect(args).toContain('--skip-download');
    expect(args).toContain('--quiet');
    expect(args).toContain('--no-warnings');
    expect(args).toContain('--ignore-errors');
    expect(args.at(-1)).toBe('ytsearch10:hello');
    expect(args).toContain('--js-runtimes');
  });

  it('adds playlist-end and lazy playlist for the documented YT Music URL', () => {
    const args = buildSearchArgs({
      target: musicSearchUrl('lofi beats'),
      fetchLimit: 5,
      playlistEnd: true,
      lazy: true,
    });
    expect(args).toContain('--playlist-end');
    expect(args[args.indexOf('--playlist-end') + 1]).toBe('5');
    expect(args).toContain('--lazy-playlist');
    expect(args.at(-1)).toBe('https://music.youtube.com/search?q=lofi%20beats#songs');
  });

  it('clears default runtimes before selecting node', () => {
    const args = buildSearchArgs({
      target: 'ytsearch1:x',
      fetchLimit: 1,
      jsRuntimeArgs: ['--no-js-runtimes', '--js-runtimes', 'node:C:/node.exe'],
    });
    expect(args.indexOf('--no-js-runtimes')).toBeLessThan(args.indexOf('--js-runtimes'));
  });

  it('surfaces actionable bot and runtime diagnostics', () => {
    expect(diagnoseYtDlpFailure('Sign in to confirm you are not a bot')).toMatch(/cookies/);
    expect(diagnoseYtDlpFailure('n challenge solving failed')).toMatch(/Deno/);
    expect(diagnoseYtDlpFailure('yt-dlp-ejs missing')).toMatch(/remote-components|EJS/);
  });
});

describe('client-side sorting', () => {
  const tracks = [
    track({ id: 'aaaaaaaaaaa', title: 'B', viewCount: 10, uploadDate: '20200101', duration: 300 }),
    track({ id: 'bbbbbbbbbbb', title: 'A', viewCount: 100, uploadDate: '20240101', duration: 120 }),
    track({ id: 'ccccccccccc', title: 'C', viewCount: null, uploadDate: null, duration: null }),
  ];

  it('sorts by views descending with nulls last', () => {
    expect(sortTracks(tracks, 'views').map((item) => item.viewCount)).toEqual([100, 10, null]);
  });

  it('sorts by upload date descending', () => {
    expect(sortTracks(tracks, 'date').map((item) => item.uploadDate)).toEqual([
      '20240101',
      '20200101',
      null,
    ]);
  });

  it('sorts by duration ascending and title alphabetically', () => {
    expect(sortTracks(tracks, 'duration').map((item) => item.duration)).toEqual([120, 300, null]);
    expect(sortTracks(tracks, 'title').map((item) => item.title)).toEqual(['A', 'B', 'C']);
  });

  it('preserves relevance order', () => {
    expect(sortTracks(tracks, 'relevance').map((item) => item.id)).toEqual(
      tracks.map((item) => item.id),
    );
  });
});
