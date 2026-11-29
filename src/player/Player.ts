import { EventEmitter } from 'node:events';
import { EMPTY_PLAYBACK, type PlaybackState, type Track } from '../types.js';
import type { EndFileInfo, MpvController, PropertyChange } from '../mpv/MpvController.js';
import { Queue, type QueueEntry } from './Queue.js';

export interface PlayerOptions {
  controller: MpvController;
  autoplay?: boolean;
}

export interface PlayerSnapshot {
  queue: readonly QueueEntry[];
  currentIndex: number;
  current: Track | null;
  playback: PlaybackState;
  lastError: string | null;
  autoplay: boolean;
}

export class Player extends EventEmitter {
  private readonly controller: MpvController;
  private readonly queue = new Queue();
  private playback: PlaybackState = { ...EMPTY_PLAYBACK };
  private lastError: string | null = null;
  private autoplay: boolean;
  private loadingTrackId: string | null = null;
  private advancing = false;

  constructor(options: PlayerOptions) {
    super();
    this.controller = options.controller;
    this.autoplay = options.autoplay ?? true;

    this.controller.on('property-change', (change) => this.handlePropertyChange(change));
    this.controller.on('end-file', (info) => this.handleEndFile(info));
    this.controller.on('file-loaded', () => this.handleFileLoaded());
    this.controller.on('start-file', () => {
      this.playback = { ...this.playback, status: 'loading', idle: false };
      this.emit('change');
    });
    this.controller.on('unexpected-exit', ({ code, signal }) => {
      this.playback = { ...this.playback, status: 'idle', idle: true };
      this.emit('player-exit', { code, signal });
      this.emit('change');
    });
    this.controller.on('log', (line: string) => {
      if (/error|failed|unable|could not/i.test(line)) this.lastError = line.slice(0, 500);
    });
  }

  get currentTrack(): Track | null {
    return this.queue.currentTrack;
  }

  get snapshot(): PlayerSnapshot {
    return {
      queue: this.queue.entries,
      currentIndex: this.queue.currentIndex,
      current: this.queue.currentTrack,
      playback: this.playback,
      lastError: this.lastError,
      autoplay: this.autoplay,
    };
  }

  setAutoplay(value: boolean): void {
    this.autoplay = value;
  }

  async playNow(track: Track, options: { start?: number } = {}): Promise<void> {
    let index = this.queue.indexOfTrack(track.id);
    if (index === -1) index = this.queue.add(track, 'end');
    this.queue.setCurrent(index);
    await this.loadCurrent(options);
  }

  async enqueue(track: Track): Promise<number> {
    if (this.queue.indexOfTrack(track.id) !== -1) {
      return this.queue.indexOfTrack(track.id);
    }
    const index = this.queue.add(track, 'end');
    this.emit('queue-change');
    this.emit('change');
    if (this.queue.currentIndex === -1) {
      this.queue.setCurrent(index);
      await this.loadCurrent();
    }
    return index;
  }

  async enqueueMany(tracks: readonly Track[]): Promise<void> {
    const wasEmpty = this.queue.currentIndex === -1;
    this.queue.addMany(tracks);
    this.emit('queue-change');
    this.emit('change');
    if (wasEmpty && this.queue.length > 0) {
      this.queue.setCurrent(0);
      await this.loadCurrent();
    }
  }

  async playNext(): Promise<void> {
    const entry = this.queue.next();
    if (!entry) {
      this.emit('end-of-queue');
      return;
    }
    await this.loadCurrent();
  }

  async playPrevious(): Promise<void> {
    const entry = this.queue.previous();
    if (!entry) return;
    await this.loadCurrent();
  }

  async playIndex(index: number): Promise<void> {
    const entry = this.queue.setCurrent(index);
    if (!entry) return;
    await this.loadCurrent();
  }

  async togglePause(): Promise<void> {
    await this.controller.togglePause();
  }

  async seekBy(seconds: number): Promise<void> {
    await this.controller.seekBy(seconds);
  }

  async setVolume(volume: number): Promise<void> {
    await this.controller.setVolume(volume);
  }

  async adjustVolume(delta: number): Promise<void> {
    const current = this.controller.state().volume;
    await this.controller.setVolume(current + delta);
  }

  async stop(): Promise<void> {
    this.loadingTrackId = null;
    await this.controller.stop();
    this.playback = { ...this.playback, status: 'stopped', paused: false, idle: true };
    this.emit('change');
  }

  removeAt(index: number): void {
    const removingCurrent = index === this.queue.currentIndex;
    this.queue.remove(index);
    this.emit('queue-change');
    this.emit('change');
    if (removingCurrent && this.queue.currentTrack) {
      void this.loadCurrent();
    }
  }

  clearQueue(): void {
    this.queue.clear();
    this.lastError = null;
    this.emit('queue-change');
    this.emit('change');
  }

  private async loadCurrent(options: { start?: number } = {}): Promise<void> {
    const entry = this.queue.current;
    if (!entry) {
      this.emit('end-of-queue');
      return;
    }

    this.loadingTrackId = entry.track.id;
    this.lastError = null;
    this.playback = {
      ...this.playback,
      status: 'loading',
      position: options.start ?? 0,
      duration: entry.track.duration,
      paused: false,
      idle: false,
      mediaTitle: entry.track.title,
    };
    this.emit('track-change', entry.track);
    this.emit('change');

    try {
      await this.controller.loadFile(entry.track.webpageUrl, {
        forcePlay: true,
        options: options.start !== undefined ? { start: options.start } : null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.markCurrentFailed(message);
    }
  }

  private handlePropertyChange(change: PropertyChange): void {
    this.playback = this.controller.state();
    this.emit('property', change);
    this.emit('change');
  }

  private handleFileLoaded(): void {
    this.loadingTrackId = null;
    this.lastError = null;
    this.playback = this.controller.state();
    this.emit('track-started', this.queue.currentTrack);
    this.emit('change');
  }

  private handleEndFile(info: EndFileInfo): void {
    switch (info.reason) {
      case 'eof':
        this.handleEof();
        break;
      case 'error':
        this.markCurrentFailed(info.error ?? 'mpv reported an error while loading this track.');
        break;
      case 'stop':
        // A loadfile replace also produces 'stop' for the previous track. Only
        // treat it as an app-level stop when we are not transitioning.
        if (this.loadingTrackId === null) {
          this.playback = { ...this.playback, status: 'stopped', paused: false, idle: true };
          this.emit('stopped');
          this.emit('change');
        }
        break;
      case 'quit':
        this.playback = { ...EMPTY_PLAYBACK };
        this.emit('quit');
        this.emit('change');
        break;
      case 'redirect':
        // Wait for the redirected entry to load; do not advance the app queue.
        this.playback = { ...this.playback, status: 'loading' };
        this.emit('redirect');
        this.emit('change');
        break;
      default:
        this.emit('unknown-end-file', info);
        break;
    }
  }

  private handleEof(): void {
    this.loadingTrackId = null;
    this.playback = { ...this.playback, status: 'idle', paused: false, idle: true, position: 0 };
    this.emit('change');

    if (!this.autoplay) {
      this.emit('ended', this.queue.currentTrack);
      return;
    }

    if (this.queue.next()) {
      void this.loadCurrent();
      return;
    }

    this.emit('ended', this.queue.currentTrack);
    this.emit('end-of-queue');
  }

  private markCurrentFailed(message: string): void {
    this.loadingTrackId = null;
    this.lastError = message;
    const index = this.queue.currentIndex;
    this.queue.markFailed(index, true);
    this.emit('track-error', { track: this.queue.currentTrack, error: message });
    this.emit('change');

    if (!this.autoplay) return;

    if (this.queue.allFailed()) {
      this.playback = { ...this.playback, status: 'error', idle: true };
      this.emit('queue-exhausted');
      this.emit('change');
      return;
    }

    void this.advanceAfterFailure();
  }

  private async advanceAfterFailure(): Promise<void> {
    if (this.advancing) return;
    this.advancing = true;
    try {
      await new Promise((resolve) => setTimeout(resolve, 250));
      // Skip any already-failed entries, but stop rather than wrapping.
      for (;;) {
        const next = this.queue.next();
        if (!next) {
          this.playback = { ...this.playback, status: 'idle', idle: true };
          this.emit('end-of-queue');
          this.emit('change');
          return;
        }
        if (!next.failed) {
          await this.loadCurrent();
          return;
        }
      }
    } finally {
      this.advancing = false;
    }
  }
}
