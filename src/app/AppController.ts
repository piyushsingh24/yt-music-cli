import type {
  AppConfig,
  PlaybackState,
  SortKey,
  SourceKind,
  Track,
} from '../types.js';
import { EMPTY_PLAYBACK } from '../types.js';
import { BinaryManager, jsRuntimeArgs, type ResolvedBinaries } from '../binaries/BinaryManager.js';
import { SearchProvider } from '../search/SearchProvider.js';
import { MpvController } from '../mpv/MpvController.js';
import { Player, type PlayerSnapshot } from '../player/Player.js';
import type { QueueEntry } from '../player/Queue.js';
import { errorHint, errorMessage } from '../util/errors.js';

export type AppPhase = 'starting' | 'bootstrapping' | 'ready' | 'error' | 'shutting-down' | 'stopped';

export interface AppSnapshot {
  phase: AppPhase;
  bootMessage: string;
  error: string | null;
  hint: string | null;
  binaries: ResolvedBinaries | null;
  results: readonly Track[];
  resultSource: SourceKind;
  resultsQuery: string;
  resultsSort: SortKey;
  searching: boolean;
  queue: readonly QueueEntry[];
  currentIndex: number;
  current: Track | null;
  playback: PlaybackState;
  lastError: string | null;
  autoplay: boolean;
  statusMessage: string | null;
}

export class AppController {
  readonly config: AppConfig;

  private phase: AppPhase = 'starting';
  private bootMessage = 'Starting...';
  private error: string | null = null;
  private hint: string | null = null;
  private binaries: ResolvedBinaries | null = null;
  private results: readonly Track[] = [];
  private resultSource: SourceKind = 'youtube';
  private resultsQuery = '';
  private resultsSort: SortKey = 'relevance';
  private searching = false;
  private statusMessage: string | null = null;

  private manager: BinaryManager | null = null;
  private searchProvider: SearchProvider | null = null;
  private controller: MpvController | null = null;
  private player: Player | null = null;

  private readonly listeners = new Set<() => void>();
  private snapshotValue: AppSnapshot;
  private initializePromise: Promise<void> | null = null;
  private searchAbort: AbortController | null = null;
  private initAbort: AbortController | null = null;
  private statusTimer: NodeJS.Timeout | null = null;
  private refreshScheduled = false;
  private quitting = false;
  private readonly logs: string[] = [];

  constructor(config: AppConfig) {
    this.config = config;
    this.snapshotValue = this.buildSnapshot();
  }

  get binariesResolved(): ResolvedBinaries | null {
    return this.binaries;
  }

  getLogs(): readonly string[] {
    return [...this.logs];
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AppSnapshot => this.snapshotValue;

  async initialize(): Promise<void> {
    if (this.initializePromise) return this.initializePromise;
    this.initializePromise = this.doInitialize();
    try {
      await this.initializePromise;
    } finally {
      if (this.phase !== 'ready') this.initializePromise = null;
    }
  }

  private async doInitialize(): Promise<void> {
    this.phase = 'bootstrapping';
    this.bootMessage = 'Checking binaries...';
    this.error = null;
    this.hint = null;
    this.refreshNow();

    const abort = new AbortController();
    this.initAbort = abort;

    try {
      const manager = new BinaryManager({
        binDir: this.config.binDir,
        allowDownload: this.config.allowBootstrap,
        signal: abort.signal,
        onProgress: (message) => {
          this.bootMessage = message;
          this.pushLog(message);
          this.scheduleRefresh();
        },
      });
      this.manager = manager;

      const binaries = await manager.ensureBinaries();
      if (abort.signal.aborted || this.quitting) return;
      this.binaries = binaries;
      this.bootMessage = 'Starting mpv...';
      this.refreshNow();

      this.searchProvider = new SearchProvider({
        ytDlpPath: binaries.ytDlp.path,
        jsRuntimeArgs: jsRuntimeArgs(binaries.jsRuntime),
        cookiesFromBrowser: this.config.cookiesFromBrowser,
        musicSearchMode: this.config.musicSearchMode,
        remoteComponents: this.config.remoteComponents,
        env: process.env,
        onLog: (line) => this.pushLog(`[yt-dlp] ${line}`),
      });

      const controller = new MpvController({
        mpvPath: binaries.mpv.path,
        binDir: binaries.binDir,
        audioOnly: this.config.audioOnly,
        cookiesFromBrowser: this.config.cookiesFromBrowser,
        ytdlPath: binaries.ytDlp.path,
        logLevel: this.config.verbose ? 'info' : 'warn',
        env: process.env,
      });
      this.controller = controller;

      controller.on('log', (line: string) => this.pushLog(`[mpv] ${line}`));
      controller.on('stderr', (line: string) => this.pushLog(`[mpv:stderr] ${line}`));
      controller.on('warning', (line: string) => this.pushLog(`[mpv:warn] ${line}`));

      await controller.start();
      if (abort.signal.aborted || this.quitting) {
        await controller.shutdown();
        return;
      }
      this.player = new Player({ controller, autoplay: true });
      this.attachPlayerEvents(this.player);

      this.phase = 'ready';
      this.bootMessage = 'Ready';
      this.setStatus('Ready. Press / to search.', 5000);
    } catch (error) {
      if (abort.signal.aborted || this.quitting) return;
      this.phase = 'error';
      this.error = errorMessage(error);
      this.hint = errorHint(error) ?? null;
      this.pushLog(`Initialization failed: ${this.error}`);
      this.refreshNow();
    }
  }

  async retryInitialize(): Promise<void> {
    if (this.quitting) return;
    await this.shutdownServices();
    this.initializePromise = null;
    this.phase = 'starting';
    this.refreshNow();
    await this.initialize();
  }

  async search(query: string, source: SourceKind, sort: SortKey): Promise<void> {
    if (!this.searchProvider) {
      this.setError('The player is not ready yet.');
      return;
    }

    this.searchAbort?.abort();
    const abort = new AbortController();
    this.searchAbort = abort;

    this.searching = true;
    this.resultsQuery = query;
    this.resultSource = source;
    this.resultsSort = sort;
    this.error = null;
    this.hint = null;
    this.refreshNow();

    try {
      const result = await this.searchProvider.search({
        query,
        limit: this.config.searchLimit,
        source,
        sort,
        signal: abort.signal,
      });
      if (abort.signal.aborted) return;
      this.results = result.tracks;
      this.setStatus(
        `Found ${result.tracks.length} result${result.tracks.length === 1 ? '' : 's'}.`,
      );
    } catch (error) {
      if (abort.signal.aborted) return;
      this.results = [];
      this.setError(errorMessage(error), errorHint(error) ?? null);
    } finally {
      if (this.searchAbort === abort) {
        this.searchAbort = null;
        this.searching = false;
        this.refreshNow();
      }
    }
  }

  async play(track: Track): Promise<void> {
    if (!this.player) return;
    try {
      await this.player.playNow(track);
      this.setStatus(`Playing: ${track.title}`);
    } catch (error) {
      this.setError(errorMessage(error), errorHint(error) ?? null);
    }
  }

  async enqueue(track: Track): Promise<void> {
    if (!this.player) return;
    try {
      const index = await this.player.enqueue(track);
      this.setStatus(`Queued at position ${index + 1}.`);
    } catch (error) {
      this.setError(errorMessage(error), errorHint(error) ?? null);
    }
  }

  async enqueueMany(tracks: readonly Track[]): Promise<void> {
    if (!this.player) return;
    await this.player.enqueueMany(tracks);
    this.setStatus(`Queued ${tracks.length} track${tracks.length === 1 ? '' : 's'}.`);
  }

  async playNext(): Promise<void> {
    await this.guard(() => this.player?.playNext());
  }

  async playPrevious(): Promise<void> {
    await this.guard(() => this.player?.playPrevious());
  }

  async playIndex(index: number): Promise<void> {
    await this.guard(() => this.player?.playIndex(index));
  }

  async togglePause(): Promise<void> {
    await this.guard(() => this.player?.togglePause());
  }

  async seekBy(seconds: number): Promise<void> {
    await this.guard(() => this.player?.seekBy(seconds));
  }

  async adjustVolume(delta: number): Promise<void> {
    await this.guard(() => this.player?.adjustVolume(delta));
  }

  async stop(): Promise<void> {
    await this.guard(() => this.player?.stop());
    this.setStatus('Stopped.');
  }

  removeAt(index: number): void {
    this.player?.removeAt(index);
  }

  clearQueue(): void {
    this.player?.clearQueue();
    this.setStatus('Queue cleared.');
  }

  setAutoplay(value: boolean): void {
    this.player?.setAutoplay(value);
    this.refreshNow();
  }

  async quit(): Promise<void> {
    if (this.quitting) return;
    this.quitting = true;
    this.phase = 'shutting-down';
    this.refreshNow();
    this.searchAbort?.abort();
    this.initAbort?.abort();
    await this.shutdownServices();
    this.phase = 'stopped';
    this.refreshNow();
  }

  killSync(): void {
    this.controller?.killSync();
  }

  private async shutdownServices(): Promise<void> {
    try {
      await this.controller?.shutdown();
    } catch {
      // Best effort.
    }
    this.player = null;
    this.controller = null;
    this.searchProvider = null;
    this.manager = null;
  }

  private async guard(action: () => Promise<void> | undefined): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.setError(errorMessage(error), errorHint(error) ?? null);
    }
  }

  private attachPlayerEvents(player: Player): void {
    player.on('change', () => this.scheduleRefresh());
    player.on('track-change', (track: Track) => {
      this.setStatus(`Loading: ${track.title}`, 0);
    });
    player.on('track-started', (track: Track | null) => {
      if (track) this.setStatus(`Playing: ${track.title}`, 5000);
    });
    player.on('track-error', ({ track, error }: { track: Track | null; error: string }) => {
      this.setError(
        `Could not play ${track?.title ?? 'track'}: ${error}`,
        'Try a different result, update yt-dlp, or pass --cookies-from-browser.',
      );
    });
    player.on('queue-exhausted', () => {
      this.setError('Every track in the queue failed to play.', 'Check the yt-dlp and mpv logs with --verbose.');
    });
    player.on('ended', () => this.scheduleRefresh());
    player.on('end-of-queue', () => this.setStatus('End of queue.', 3000));
    player.on('player-exit', ({ code, signal }: { code: number | null; signal: string | null }) => {
      this.setError(`mpv exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'}).`);
    });
  }

  private buildSnapshot(): AppSnapshot {
    const player: PlayerSnapshot | undefined = this.player?.snapshot;
    return {
      phase: this.phase,
      bootMessage: this.bootMessage,
      error: this.error,
      hint: this.hint,
      binaries: this.binaries,
      results: this.results,
      resultSource: this.resultSource,
      resultsQuery: this.resultsQuery,
      resultsSort: this.resultsSort,
      searching: this.searching,
      queue: player?.queue ?? [],
      currentIndex: player?.currentIndex ?? -1,
      current: player?.current ?? null,
      playback: player?.playback ?? { ...EMPTY_PLAYBACK },
      lastError: player?.lastError ?? null,
      autoplay: player?.autoplay ?? true,
      statusMessage: this.statusMessage,
    };
  }

  private refreshNow(): void {
    this.refreshScheduled = false;
    this.snapshotValue = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private scheduleRefresh(): void {
    if (this.refreshScheduled) return;
    this.refreshScheduled = true;
    const timer = setTimeout(() => {
      this.refreshScheduled = false;
      this.refreshNow();
    }, 150);
    timer.unref?.();
  }

  private setStatus(message: string | null, autoClearMs = 4000): void {
    this.statusMessage = message;
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = null;
    if (message && autoClearMs > 0) {
      this.statusTimer = setTimeout(() => {
        this.statusMessage = null;
        this.refreshNow();
      }, autoClearMs);
      this.statusTimer.unref?.();
    }
    this.refreshNow();
  }

  private setError(message: string | null, hint: string | null = null): void {
    this.error = message;
    this.hint = hint;
    this.refreshNow();
  }

  private pushLog(line: string): void {
    this.logs.push(line);
    if (this.logs.length > 400) this.logs.shift();
  }
}
