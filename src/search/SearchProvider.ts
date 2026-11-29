import type {
  MusicSearchMode,
  SearchOptions,
  SearchResult,
  SortKey,
  SourceKind,
  Track,
} from '../types.js';
import { execFileStreaming } from '../util/exec.js';
import { tryParseJson } from '../util/ndjson.js';
import { SearchError, errorMessage } from '../util/errors.js';
import {
  buildSearchArgs,
  diagnoseYtDlpFailure,
  isPlaylistLike,
  isUrlLike,
  isYouTubeVideoId,
  musicSearchUrl,
} from './args.js';
import { canonicalWatchUrl, normalizeEntries } from './normalize.js';
import { sortTracks } from './sort.js';

export interface SearchProviderOptions {
  ytDlpPath: string;
  jsRuntimeArgs?: readonly string[];
  cookiesFromBrowser?: string | null;
  musicSearchMode?: MusicSearchMode;
  remoteComponents?: string | null;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  onLog?: (line: string) => void;
}

interface ExecuteResult {
  entries: unknown[];
  stderr: string;
  code: number | null;
}

interface ResolvedTarget {
  value: string;
  kind: 'query' | 'url';
  playlist: boolean;
  source: SourceKind;
}

export class SearchProvider {
  private readonly ytDlpPath: string;
  private readonly jsRuntimeArgs: readonly string[];
  private readonly cookiesFromBrowser: string | null;
  private readonly musicSearchMode: MusicSearchMode;
  private readonly remoteComponents: string | null;
  private readonly timeoutMs: number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly onLog: (line: string) => void;
  private musicPrefixSupported: boolean | null = null;

  constructor(options: SearchProviderOptions) {
    this.ytDlpPath = options.ytDlpPath;
    this.jsRuntimeArgs = options.jsRuntimeArgs ?? [];
    this.cookiesFromBrowser = options.cookiesFromBrowser ?? null;
    this.musicSearchMode = options.musicSearchMode ?? 'url';
    this.remoteComponents = options.remoteComponents ?? null;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.env = options.env ?? process.env;
    this.onLog = options.onLog ?? (() => undefined);
  }

  async search(options: SearchOptions): Promise<SearchResult> {
    const query = options.query.trim();
    if (query.length === 0) throw new SearchError('Search query is empty.');

    const limit = Math.max(1, Math.floor(options.limit));
    const sort: SortKey = options.sort ?? 'relevance';
    const fetchLimit =
      sort === 'relevance' ? limit : Math.min(Math.max(limit * 4, limit), 50);

    const target = this.resolveTarget(query, options.source, options.single === true);
    let playlistEnd = false;
    let lazy = false;
    let noPlaylist = false;

    if (target.kind === 'query') {
      if (target.source === 'youtube-music') {
        const usePrefix = await this.shouldUseMusicPrefix(query, options);
        if (usePrefix) {
          target.value = `ytmsearch${fetchLimit}:${query}`;
        } else {
          target.value = musicSearchUrl(query);
          playlistEnd = true;
          lazy = true;
        }
      } else {
        target.value = `ytsearch${fetchLimit}:${query}`;
      }
    } else {
      playlistEnd = target.playlist;
      lazy = target.playlist;
      noPlaylist = options.single === true || !target.playlist;
    }

    const args = buildSearchArgs({
      target: target.value,
      fetchLimit,
      playlistEnd,
      lazy,
      noPlaylist,
      jsRuntimeArgs: this.jsRuntimeArgs,
      cookiesFromBrowser: this.cookiesFromBrowser,
      remoteComponents: this.remoteComponents,
      approximateDate: true,
    });

    const result = await this.execute(args, options);
    const normalized = normalizeEntries(result.entries, target.source);
    const tracks = sortTracks(normalized, sort).slice(0, limit);

    if (tracks.length === 0) {
      const hint =
        diagnoseYtDlpFailure(result.stderr) ??
        (result.entries.length > 0
          ? 'yt-dlp returned entries, but none were playable videos.'
          : result.code !== 0
            ? 'yt-dlp exited with an error. Run with --verbose for the full output.'
            : 'The search returned no results.');
      throw new SearchError(`No playable results found for "${query}".`, hint);
    }

    return { tracks, rawCount: normalized.length, stderr: result.stderr };
  }

  private resolveTarget(
    query: string,
    requestedSource: SourceKind,
    single = false,
  ): ResolvedTarget {
    if (isYouTubeVideoId(query)) {
      const source = requestedSource;
      return {
        value: canonicalWatchUrl(query, source),
        kind: 'url',
        playlist: false,
        source,
      };
    }

    if (isUrlLike(query)) {
      const source: SourceKind = /music\.youtube\.com/i.test(query)
        ? 'youtube-music'
        : requestedSource;
      return {
        value: query,
        kind: 'url',
        playlist: single ? false : isPlaylistLike(query),
        source,
      };
    }

    return { value: query, kind: 'query', playlist: false, source: requestedSource };
  }

  private async shouldUseMusicPrefix(query: string, options: SearchOptions): Promise<boolean> {
    if (this.musicSearchMode === 'prefix') return true;
    if (this.musicSearchMode === 'url') return false;
    if (this.musicPrefixSupported !== null) return this.musicPrefixSupported;

    const args = buildSearchArgs({
      target: `ytmsearch1:${query}`,
      fetchLimit: 1,
      jsRuntimeArgs: this.jsRuntimeArgs,
      cookiesFromBrowser: this.cookiesFromBrowser,
      remoteComponents: this.remoteComponents,
      approximateDate: true,
    });

    try {
      const result = await this.execute(args, options, {
        timeoutMs: Math.min(this.timeoutMs, 20_000),
      });
      this.musicPrefixSupported =
        normalizeEntries(result.entries, 'youtube-music').length > 0;
    } catch (error) {
      this.musicPrefixSupported = false;
      this.onLog(`ytmsearch probe failed: ${errorMessage(error)}`);
    }

    this.onLog(
      this.musicPrefixSupported
        ? 'Using ytmsearch prefix for YouTube Music.'
        : 'Using youtube:music:search_url fallback for YouTube Music.',
    );
    return this.musicPrefixSupported;
  }

  private async execute(
    args: readonly string[],
    options: SearchOptions,
    overrides: { timeoutMs?: number } = {},
  ): Promise<ExecuteResult> {
    const entries: unknown[] = [];
    const stderr: string[] = [];
    let code: number | null = null;

    try {
      const result = await execFileStreaming(this.ytDlpPath, args, {
        timeoutMs: overrides.timeoutMs ?? this.timeoutMs,
        signal: options.signal,
        env: this.env,
        onStdoutLine: (line) => {
          const parsed = tryParseJson(line);
          if (parsed !== undefined) entries.push(parsed);
        },
        onStderrLine: (line) => {
          stderr.push(line);
          this.onLog(line);
        },
      });
      code = result.code;
    } catch (error) {
      throw new SearchError(
        `Failed to run yt-dlp: ${errorMessage(error)}`,
        'Check that yt-dlp is installed, executable, and able to reach YouTube.',
      );
    }

    return { entries, stderr: stderr.join('\n'), code };
  }
}

export type { Track };
