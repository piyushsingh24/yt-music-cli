import { EventEmitter } from 'node:events';
import type { Duplex } from 'node:stream';
import { LineBuffer } from '../util/linebuffer.js';
import { MpvError } from '../util/errors.js';
import {
  decodeLine,
  encodeMessage,
  isMpvEvent,
  type MpvCommandArg,
  type MpvEvent,
  type MpvIncoming,
  type MpvReply,
} from './protocol.js';

interface PendingRequest {
  command: string;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export interface IpcClientOptions {
  defaultTimeoutMs?: number;
  maxRequestId?: number;
}

export interface IpcClient {
  on(event: 'event', listener: (event: MpvEvent) => void): this;
  on(event: 'close', listener: (reason: Error) => void): this;
  on(event: 'warning', listener: (message: string) => void): this;
  on(event: 'unindexed', listener: (reply: MpvReply) => void): this;
  once(event: 'event', listener: (event: MpvEvent) => void): this;
  once(event: 'close', listener: (reason: Error) => void): this;
  once(event: 'warning', listener: (message: string) => void): this;
  once(event: 'unindexed', listener: (reply: MpvReply) => void): this;
}

/**
 * Bidirectional, request-multiplexed client for mpv's JSON IPC protocol.
 *
 * The underlying stream is any Duplex. In production that is a net.Socket
 * (Node/libuv handles Windows named pipes and Unix domain sockets); tests
 * inject an in-memory Duplex.
 */
export class IpcClient extends EventEmitter {
  private readonly stream: Duplex;
  private readonly defaultTimeoutMs: number;
  private readonly maxRequestId: number;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly lines = new LineBuffer();
  private nextId = 1;
  private closed = false;
  private closeReason: Error | null = null;

  constructor(stream: Duplex, options: IpcClientOptions = {}) {
    super();
    this.stream = stream;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 10_000;
    this.maxRequestId = options.maxRequestId ?? 1_000_000_000;

    this.stream.on('data', this.handleData);
    this.stream.on('error', this.handleStreamError);
    this.stream.on('close', this.handleStreamClose);
    this.stream.on('end', this.handleStreamClose);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  command(
    name: string,
    args: readonly MpvCommandArg[] = [],
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(this.closeReason ?? new MpvError('mpv IPC connection is closed.'));
    }

    const requestId = this.allocateRequestId();
    let line: string;
    try {
      line = encodeMessage({
        command: [name, ...args],
        request_id: requestId,
      });
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new MpvError(`mpv command "${name}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(requestId, { command: name, resolve, reject, timer });

      this.stream.write(line, (error?: Error | null) => {
        if (!error) return;
        const entry = this.pending.get(requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(requestId);
        }
        reject(error);
      });
    });
  }

  close(): void {
    if (this.closed) return;
    this.finalize(new MpvError('mpv IPC client was closed.'));
    this.stream.destroy();
  }

  private allocateRequestId(): number {
    const id = this.nextId;
    this.nextId += 1;
    if (this.nextId > this.maxRequestId) this.nextId = 1;
    return id;
  }

  private readonly handleData = (chunk: Buffer | string): void => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of this.lines.push(text)) this.handleLine(line);
  };

  private handleLine(line: string): void {
    const message: MpvIncoming | null = decodeLine(line);
    if (!message) {
      this.emit('warning', `Unparseable mpv IPC line: ${line}`);
      return;
    }

    if (isMpvEvent(message)) {
      this.emit('event', message);
      return;
    }

    const reply = message;
    const requestId = typeof reply.request_id === 'number' ? reply.request_id : 0;
    if (requestId === 0) {
      this.emit('unindexed', reply);
      return;
    }

    const entry = this.pending.get(requestId);
    if (!entry) {
      this.emit('warning', `Unmatched mpv reply for request_id ${requestId}.`);
      return;
    }

    this.pending.delete(requestId);
    clearTimeout(entry.timer);
    if (reply.error === 'success') entry.resolve(reply.data);
    else entry.reject(new MpvError(`mpv command "${entry.command}" failed: ${reply.error}`));
  }

  private readonly handleStreamError = (error: Error): void => {
    this.finalize(error);
  };

  private readonly handleStreamClose = (): void => {
    this.finalize(this.closeReason ?? new MpvError('mpv IPC connection closed.'));
  };

  private finalize(reason: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;

    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      this.pending.delete(id);
    }

    this.stream.off('data', this.handleData);
    this.stream.off('error', this.handleStreamError);
    this.stream.off('close', this.handleStreamClose);
    this.stream.off('end', this.handleStreamClose);
    this.emit('close', reason);
  }
}
