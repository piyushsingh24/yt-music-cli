export type SourceKind = 'youtube' | 'youtube-music';

export type SortKey = 'relevance' | 'views' | 'date' | 'duration' | 'title';

export interface Track {
  id: string;
  title: string;
  url: string;
  webpageUrl: string;
  duration: number | null;
  uploader: string | null;
  channel: string | null;
  description: string | null;
  uploadDate: string | null;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
  thumbnail: string | null;
  source: SourceKind;
  isLive: boolean;
}

export interface SearchOptions {
  query: string;
  limit: number;
  source: SourceKind;
  sort?: SortKey;
  cookiesFromBrowser?: string | null;
  signal?: AbortSignal;
  /** Treat a URL/ID target as a single video, even if it carries playlist params. */
  single?: boolean;
}

export interface SearchResult {
  tracks: Track[];
  rawCount: number;
  stderr: string;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'stopped' | 'error';

export interface PlaybackState {
  status: PlaybackStatus;
  position: number | null;
  duration: number | null;
  volume: number;
  paused: boolean;
  idle: boolean;
  mediaTitle: string | null;
}

export const EMPTY_PLAYBACK: PlaybackState = {
  status: 'idle',
  position: null,
  duration: null,
  volume: 100,
  paused: false,
  idle: true,
  mediaTitle: null,
};

export type MusicSearchMode = 'url' | 'prefix' | 'auto';

export interface AppConfig {
  binDir: string;
  allowBootstrap: boolean;
  cookiesFromBrowser: string | null;
  musicSearchMode: MusicSearchMode;
  remoteComponents: string | null;
  searchLimit: number;
  audioOnly: boolean;
  verbose: boolean;
}

export interface RawSearchEntry {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  webpage_url?: unknown;
  original_url?: unknown;
  duration?: unknown;
  uploader?: unknown;
  channel?: unknown;
  description?: unknown;
  upload_date?: unknown;
  view_count?: unknown;
  like_count?: unknown;
  comment_count?: unknown;
  thumbnail?: unknown;
  thumbnails?: unknown;
  is_live?: unknown;
  live_status?: unknown;
  ie_key?: unknown;
  _type?: unknown;
}
