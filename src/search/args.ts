export interface SearchArgsOptions {
  target: string;
  fetchLimit: number;
  playlistEnd?: boolean;
  lazy?: boolean;
  noPlaylist?: boolean;
  jsRuntimeArgs?: readonly string[];
  cookiesFromBrowser?: string | null;
  remoteComponents?: string | null;
  approximateDate?: boolean;
}

export function musicSearchUrl(query: string): string {
  return `https://music.youtube.com/search?q=${encodeURIComponent(query)}#songs`;
}

export function isUrlLike(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function isYouTubeVideoId(value: string): boolean {
  return /^[A-Za-z0-9_-]{11}$/.test(value.trim());
}

export function isPlaylistLike(value: string): boolean {
  return (
    /[?&]list=/i.test(value) ||
    /\/(playlist|channel|@|c\/|user\/|results|hashtag)/i.test(value) ||
    /music\.youtube\.com\/search/i.test(value)
  );
}

/**
 * yt-dlp accepts options before or after the target; we place them first so the
 * target can never be mistaken for a flag value.
 */
export function buildSearchArgs(options: SearchArgsOptions): string[] {
  const args: string[] = [
    '--dump-json',
    '--flat-playlist',
    '--skip-download',
    '--quiet',
    '--no-warnings',
    '--ignore-errors',
    '--no-progress',
  ];

  if (options.playlistEnd) args.push('--playlist-end', String(options.fetchLimit));
  if (options.lazy) args.push('--lazy-playlist');
  if (options.noPlaylist) args.push('--no-playlist');
  if (options.approximateDate) {
    args.push('--extractor-args', 'youtubetab:approximate_date');
  }
  if (options.jsRuntimeArgs && options.jsRuntimeArgs.length > 0) {
    args.push(...options.jsRuntimeArgs);
  }
  if (options.cookiesFromBrowser) {
    args.push('--cookies-from-browser', options.cookiesFromBrowser);
  }
  if (options.remoteComponents) {
    args.push('--remote-components', options.remoteComponents);
  }
  args.push(options.target);
  return args;
}

export function diagnoseYtDlpFailure(stderr: string): string | undefined {
  const text = stderr.toLowerCase();
  if (/sign in to confirm|not a bot|bot check|confirm you're not a bot/.test(text)) {
    return 'YouTube requested bot verification. Retry with --cookies-from-browser chrome (or firefox), or wait a few minutes.';
  }
  if (/n challenge|nsig|unable to extract|signature/.test(text)) {
    return 'yt-dlp could not solve the YouTube challenge. Update yt-dlp and install Deno (recommended) so yt-dlp-ejs can run.';
  }
  if (/yt-dlp-ejs|ejs|javascript runtime|js runtime|deno|quickjs/.test(text)) {
    return 'yt-dlp-ejs scripts or a JavaScript runtime are missing. Use an official yt-dlp build or pass --remote-components ejs:github.';
  }
  if (/rate.?limit|429|too many requests/.test(text)) {
    return 'YouTube rate limit hit. Space searches apart, lower the result count, or use --cookies-from-browser.';
  }
  if (/isrc/.test(text)) {
    return 'ISRC lookups are known to fail on YouTube Music search. Try the track title and artist instead.';
  }
  return undefined;
}
