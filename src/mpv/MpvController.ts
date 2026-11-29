import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import net from 'node:net';
import type { PlaybackState, PlaybackStatus } from '../types.js';
import { LineBuffer } from '../util/linebuffer.js';
import { MpvError, errorMessage } from '../util/errors.js';
import { envWithBinDirs } from '../util/env.js';
import { execFileCapture } from '../util/exec.js';
import { IpcClient } from './IpcClient.js';
import { cleanupPipe, connectToPipe, createPipePath } from './pipe.js';
import { buildLoadFileCommand, type LoadFileOptions } from './loadfile.js';
import type { MpvCommandArg, MpvEvent } from './protocol.js';

export interface EndFileInfo {
  reason: string;
  error?: string;
  playlistEntryId?: number | string;
  raw: MpvEvent;
}

export interface PropertyChange {
  name: string;
  data: unknown;
}

export interface MpvControllerOptions {
  mpvPath: string;
  binDir?: string;
  pipePath?: string;
  audioOnly?: boolean;
  ytdlPath?: string | null;
  ytdlFormat?: string | null;
  cookiesFromBrowser?: string | null;
  extraArgs?: readonly string[];
  env?: NodeJS.ProcessEnv;
  commandTimeoutMs?: number;
  startTimeoutMs?: number;
  version?: string;
  logLevel?: string;
}

const OBSERVED_PROPERTIES = [
  'time-pos',
  'duration',
  'pause',
  'volume',
  'media-title',
  'idle-active',
  'core-idle',
  'path',
] as const;

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.off('exit', onExit);
      resolve();
    }, timeoutMs);
    timer.unref?.();
    const onExit = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    child.once('exit', onExit);
  });
}

export class MpvController extends EventEmitter {
  private readonly mpvPath: string;
  private readonly binDir: string;
  private readonly audioOnly: boolean;
  private readonly ytdlPath: string | null;
  private readonly ytdlFormat: string | null;
  private readonly cookiesFromBrowser: string | null;
  private readonly extraArgs: readonly string[];
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly commandTimeoutMs: number;
  private readonly startTimeoutMs: number;
  private readonly logLevel: string;
  private readonly injectedVersion: string | null;

  private child: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private ipc: IpcClient | null = null;
  private started = false;
  private shuttingDown = false;
  private pipePathValue: string;
  private versionValue: string | null = null;
  private readonly observedNames = new Map<number, string>();
  private readonly observedValues = new Map<string, unknown>();
  private readonly logLines: string[] = [];
  private readonly stderrLines = new LineBuffer();

  constructor(options: MpvControllerOptions) {
    super();
    this.mpvPath = options.mpvPath;
    this.binDir = options.binDir ?? path.dirname(options.mpvPath);
    this.audioOnly = options.audioOnly ?? true;
    this.ytdlPath = options.ytdlPath ?? null;
    this.ytdlFormat = options.ytdlFormat ?? null;
    this.cookiesFromBrowser = options.cookiesFromBrowser ?? null;
    this.extraArgs = options.extraArgs ?? [];
    this.baseEnv = options.env ?? process.env;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 10_000;
    this.startTimeoutMs = options.startTimeoutMs ?? 15_000;
    this.logLevel = options.logLevel ?? 'warn';
    this.injectedVersion = options.version ?? null;
    this.pipePathValue = options.pipePath ?? createPipePath();
  }

  get pipePath(): string {
    return this.pipePathValue;
  }

  get version(): string | null {
    return this.versionValue;
  }

  get logs(): readonly string[] {
    return [...this.logLines];
  }

  async start(): Promise<this> {
    if (this.started) return this;

    this.pipePathValue = this.pipePathValue || createPipePath();
    await cleanupPipe(this.pipePathValue);

    const args = this.buildArgs();
    this.pushLog(`spawn: "${this.mpvPath}" ${args.join(' ')}`);

    const child = spawn(this.mpvPath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: this.buildEnv(),
    });
    this.child = child;

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => this.handleStderr(chunk));
    child.on('error', (error) => {
      this.pushLog(`spawn error: ${error.message}`);
      this.emit('error', error);
    });
    child.on('exit', (code, signal) => this.handleChildExit(code, signal));

    try {
      this.socket = await connectToPipe(this.pipePathValue, {
        timeoutMs: this.startTimeoutMs,
      });
      this.ipc = new IpcClient(this.socket, { defaultTimeoutMs: this.commandTimeoutMs });
      this.ipc.on('event', (event) => this.handleMpvEvent(event));
      this.ipc.on('close', (reason) => this.emit('ipc-close', reason));
      this.ipc.on('warning', (message) => {
        this.pushLog(`ipc: ${message}`);
        this.emit('warning', message);
      });

      await this.requestLogMessages();
      this.versionValue = this.injectedVersion ?? (await this.probeVersion());
      await this.observeProperties();
      this.started = true;
      this.emit('ready');
      return this;
    } catch (error) {
      const detail = this.logLines.slice(-8).join(' | ');
      await this.shutdown();
      throw new MpvError(
        `Failed to start mpv IPC: ${errorMessage(error)}`,
        detail.length > 0 ? detail : undefined,
        error,
      );
    }
  }

  async loadFile(url: string, options: LoadFileOptions = {}): Promise<void> {
    const ipc = this.requireIpc();
    const command = buildLoadFileCommand(this.versionValue ?? '0.0.0', url, options);
    const [name, ...args] = command;
    this.pushLog(`loadfile: ${url}`);
    await ipc.command(name as string, args, this.commandTimeoutMs);
  }

  async stop(): Promise<void> {
    await this.requireIpc().command('stop', [], this.commandTimeoutMs);
  }

  async pause(): Promise<void> {
    await this.setProperty('pause', true);
  }

  async resume(): Promise<void> {
    await this.setProperty('pause', false);
  }

  async togglePause(): Promise<void> {
    await this.requireIpc().command('cycle', ['pause'], this.commandTimeoutMs);
  }

  async seekBy(seconds: number): Promise<void> {
    await this.requireIpc().command('seek', [seconds, 'relative'], this.commandTimeoutMs);
  }

  async seekTo(seconds: number): Promise<void> {
    await this.requireIpc().command('seek', [seconds, 'absolute'], this.commandTimeoutMs);
  }

  async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(130, Math.round(volume)));
    await this.setProperty('volume', clamped);
  }

  async getProperty(name: string): Promise<unknown> {
    return this.requireIpc().command('get_property', [name], this.commandTimeoutMs);
  }

  async setProperty(name: string, value: MpvCommandArg): Promise<void> {
    await this.requireIpc().command('set_property', [name, value], this.commandTimeoutMs);
  }

  async command(
    name: string,
    args: readonly MpvCommandArg[] = [],
    timeoutMs = this.commandTimeoutMs,
  ): Promise<unknown> {
    return this.requireIpc().command(name, args, timeoutMs);
  }

  state(): PlaybackState {
    const position = this.numberProperty('time-pos');
    const duration = this.numberProperty('duration');
    const volume = this.numberProperty('volume') ?? 100;
    const paused = this.observedValues.get('pause') === true;
    const idle = this.observedValues.get('idle-active') === true;
    const pathValue = this.observedValues.get('path');
    const mediaTitleValue = this.observedValues.get('media-title');
    const mediaTitle = typeof mediaTitleValue === 'string' ? mediaTitleValue : null;

    let status: PlaybackStatus = 'idle';
    if (!idle) {
      if (paused) status = 'paused';
      else if (position !== null || typeof pathValue === 'string') status = 'playing';
      else status = 'loading';
    }

    return { status, position, duration, volume, paused, idle, mediaTitle };
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;

    try {
      if (this.ipc && !this.ipc.isClosed) {
        await this.ipc.command('quit', [], 2_000);
      }
    } catch {
      // The process may already be gone.
    }

    const child = this.child;
    if (child && child.exitCode === null) {
      await waitForExit(child, 2_500);
      if (child.exitCode === null) {
        child.kill('SIGTERM');
        await waitForExit(child, 1_500);
      }
      if (child.exitCode === null) {
        child.kill('SIGKILL');
        await waitForExit(child, 1_000);
      }
    }

    this.ipc?.close();
    this.socket?.destroy();
    await cleanupPipe(this.pipePathValue);

    this.child = null;
    this.ipc = null;
    this.socket = null;
    this.started = false;
    this.emit('shutdown-complete');
  }

  /** Best-effort synchronous cleanup for process 'exit' handlers. */
  killSync(): void {
    try {
      if (this.child && this.child.exitCode === null) this.child.kill('SIGKILL');
    } catch {
      // Ignore.
    }
  }

  private requireIpc(): IpcClient {
    if (!this.ipc || this.ipc.isClosed) {
      throw new MpvError('mpv IPC is not connected.');
    }
    return this.ipc;
  }

  private numberProperty(name: string): number | null {
    const value = this.observedValues.get(name);
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  private buildArgs(): string[] {
    const args: string[] = [
      '--idle=yes',
      '--no-terminal',
      `--input-ipc-server=${this.pipePathValue}`,
      '--force-window=no',
      '--audio-display=no',
      '--osc=no',
      '--input-default-bindings=no',
      '--input-vo-keyboard=no',
      '--keep-open=no',
      '--audio-client-name=yt-music-cli',
      `--msg-level=all=${this.logLevel}`,
      '--ytdl=yes',
    ];

    if (this.audioOnly) {
      args.push('--no-video', '--ytdl-format=bestaudio/best');
    } else {
      args.push('--ytdl-format=bestvideo+bestaudio/best');
    }

    if (this.ytdlFormat) args.push(`--ytdl-format=${this.ytdlFormat}`);

    if (this.cookiesFromBrowser) {
      const browser = this.cookiesFromBrowser.replace(/[\r\n]/g, '').trim();
      if (browser.includes(',')) {
        throw new MpvError('--cookies-from-browser must not contain commas when forwarded to mpv.');
      }
      args.push(`--ytdl-raw-options=cookies-from-browser=${browser}`);
    }

    args.push(...this.extraArgs);
    return args;
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const extra = [path.dirname(this.mpvPath)];
    if (this.ytdlPath) extra.push(path.dirname(this.ytdlPath));
    return envWithBinDirs(this.binDir, extra, this.baseEnv);
  }

  private async requestLogMessages(): Promise<void> {
    if (!this.ipc) return;
    try {
      await this.ipc.command('request_log_messages', [this.logLevel]);
    } catch (error) {
      this.emit('warning', `request_log_messages failed: ${errorMessage(error)}`);
    }
  }

  private async probeVersion(): Promise<string> {
    if (this.ipc) {
      try {
        const value = await this.ipc.command('get_property', ['mpv-version']);
        if (typeof value === 'string' && value.trim().length > 0) return value.trim();
      } catch {
        // Fall back to running --version.
      }
    }

    try {
      const result = await execFileCapture(this.mpvPath, ['--version'], {
        timeoutMs: 10_000,
        env: this.baseEnv,
      });
      const line = result.stdout
        .split(/\r?\n/)
        .map((candidate) => candidate.trim())
        .find((candidate) => candidate.length > 0);
      if (line) return line;
    } catch {
      // Fall through.
    }

    throw new MpvError('Could not determine the mpv version.');
  }

  private async observeProperties(): Promise<void> {
    if (!this.ipc) return;
    for (let index = 0; index < OBSERVED_PROPERTIES.length; index += 1) {
      const name = OBSERVED_PROPERTIES[index];
      if (!name) continue;
      const id = index + 1;
      this.observedNames.set(id, name);
      try {
        await this.ipc.command('observe_property', [id, name]);
      } catch (error) {
        this.emit('warning', `Could not observe ${name}: ${errorMessage(error)}`);
      }
    }
  }

  private handleMpvEvent(event: MpvEvent): void {
    this.emit('mpv-event', event);

    switch (event.event) {
      case 'property-change': {
        const name =
          typeof event.name === 'string'
            ? event.name
            : typeof event.id === 'number'
              ? this.observedNames.get(event.id)
              : undefined;
        if (!name) break;
        this.observedValues.set(name, event.data);
        this.emit('property-change', { name, data: event.data } satisfies PropertyChange);
        break;
      }
      case 'end-file': {
        const reason = typeof event.reason === 'string' ? event.reason : 'unknown';
        let errorText = typeof event.error === 'string' ? event.error : undefined;
        if (reason === 'error' && !errorText) errorText = this.lastErrorLog();
        const info: EndFileInfo = {
          reason,
          error: errorText,
          playlistEntryId:
            typeof event.playlist_entry_id === 'number' ||
            typeof event.playlist_entry_id === 'string'
              ? event.playlist_entry_id
              : undefined,
          raw: event,
        };
        this.pushLog(`end-file: reason=${reason}${errorText ? ` error=${errorText}` : ''}`);
        this.emit('end-file', info);
        break;
      }
      case 'file-loaded':
        this.emit('file-loaded', event);
        break;
      case 'start-file':
        this.emit('start-file', event);
        break;
      case 'shutdown':
        this.emit('shutdown', event);
        break;
      case 'log-message': {
        const text = typeof event.text === 'string' ? event.text.replace(/\r?\n$/, '') : '';
        if (text.length > 0) {
          this.pushLog(text);
          this.emit('log', text);
        }
        break;
      }
      default:
        break;
    }
  }

  private handleStderr(chunk: string): void {
    for (const line of this.stderrLines.push(chunk)) {
      this.pushLog(`stderr: ${line}`);
      this.emit('stderr', line);
    }
  }

  private lastErrorLog(): string | undefined {
    for (let index = this.logLines.length - 1; index >= 0; index -= 1) {
      const line = this.logLines[index];
      if (!line) continue;
      if (/error|failed|unable|could not|not found|403|401/i.test(line)) {
        return line.slice(0, 500);
      }
    }
    const last = this.logLines[this.logLines.length - 1];
    return last ? last.slice(0, 500) : undefined;
  }

  private pushLog(line: string): void {
    this.logLines.push(line);
    if (this.logLines.length > 200) this.logLines.shift();
  }

  private handleChildExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.pushLog(`mpv exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
    this.emit('exit', { code, signal });
    if (!this.shuttingDown) this.emit('unexpected-exit', { code, signal });
    this.ipc?.close();
  }
}
