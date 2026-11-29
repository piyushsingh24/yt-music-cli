import { describe, expect, it } from 'vitest';
import {
  buildLoadFileCommand,
  mpvVersionAtLeast,
  parseMpvVersion,
  resolveLoadFileFlags,
  serializeLoadFileOptions,
} from '../src/mpv/loadfile.js';

describe('mpv version parsing', () => {
  it('parses mpv version strings', () => {
    expect(parseMpvVersion('mpv 0.42.0')).toEqual({ major: 0, minor: 42, patch: 0 });
    expect(parseMpvVersion('mpv 0.38.0-1-gabc')).toEqual({ major: 0, minor: 38, patch: 0 });
    expect(parseMpvVersion('nonsense')).toBeNull();
  });

  it('compares versions', () => {
    expect(mpvVersionAtLeast('mpv 0.38.0', [0, 38, 0])).toBe(true);
    expect(mpvVersionAtLeast('mpv 0.37.9', [0, 38, 0])).toBe(false);
    expect(mpvVersionAtLeast('mpv 0.42.0', [0, 42, 0])).toBe(true);
    expect(mpvVersionAtLeast('unknown', [0, 38, 0])).toBe(false);
  });
});

describe('loadfile argument construction', () => {
  it('uses third-argument options before mpv 0.38', () => {
    expect(
      buildLoadFileCommand('mpv 0.37.0', 'https://youtu.be/abc', {
        options: { start: 30, pause: false },
      }),
    ).toEqual(['loadfile', 'https://youtu.be/abc', 'replace', 'start=30,pause=no']);
  });

  it('inserts index -1 before options from mpv 0.38', () => {
    expect(
      buildLoadFileCommand('mpv 0.38.0', 'https://youtu.be/abc', {
        options: { start: 30 },
      }),
    ).toEqual(['loadfile', 'https://youtu.be/abc', 'replace', -1, 'start=30']);
  });

  it('omits the index when no options are passed', () => {
    expect(buildLoadFileCommand('mpv 0.42.0', 'url', {})).toEqual([
      'loadfile',
      'url',
      'replace',
    ]);
  });

  it('honors an explicit index on modern mpv', () => {
    expect(
      buildLoadFileCommand('mpv 0.40.0', 'url', { index: 2, options: 'volume=50' }),
    ).toEqual(['loadfile', 'url', 'replace', 2, 'volume=50']);
  });

  it('uses combined flags with play on mpv 0.42+', () => {
    expect(resolveLoadFileFlags('mpv 0.42.0', { flags: ['append'], forcePlay: true })).toBe(
      'append+play',
    );
    expect(
      buildLoadFileCommand('mpv 0.42.0', 'url', { flags: ['append'], forcePlay: true }),
    ).toEqual(['loadfile', 'url', 'append+play']);
  });

  it('maps forced playback to legacy flags before 0.42', () => {
    expect(resolveLoadFileFlags('mpv 0.38.0', { flags: ['append'], forcePlay: true })).toBe(
      'append-play',
    );
    expect(resolveLoadFileFlags('mpv 0.37.0', { flags: ['replace'], forcePlay: true })).toBe(
      'replace',
    );
  });

  it('serializes option values', () => {
    expect(serializeLoadFileOptions({ start: 5, pause: true, 'vid': false })).toBe(
      'start=5,pause=yes,vid=no',
    );
    expect(serializeLoadFileOptions(null)).toBeNull();
  });
});
