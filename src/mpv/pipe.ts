import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export function createPipePath(platform: NodeJS.Platform = process.platform): string {
  const token = `${process.pid}-${randomBytes(6).toString('hex')}`;
  if (platform === 'win32') {
    return `\\\\.\\pipe\\yt-music-cli-mpv-${token}`;
  }
  return path.join(os.tmpdir(), `yt-music-cli-mpv-${token}.sock`);
}

export function isWindowsNamedPipe(pipePath: string): boolean {
  return pipePath.startsWith('\\\\');
}

export interface ConnectOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}

/**
 * mpv creates its IPC endpoint asynchronously after spawning. Retry connecting
 * until the endpoint exists or the deadline expires.
 */
export async function connectToPipe(
  pipePath: string,
  options: ConnectOptions = {},
): Promise<net.Socket> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const intervalMs = options.intervalMs ?? 100;
  const deadline = Date.now() + timeoutMs;
  let lastError: Error | null = null;

  for (;;) {
    if (options.signal?.aborted) {
      throw new Error('Aborted while connecting to mpv IPC.');
    }

    try {
      return await new Promise<net.Socket>((resolve, reject) => {
        const socket = net.createConnection(pipePath);
        const onError = (error: Error): void => {
          socket.destroy();
          reject(error);
        };
        socket.once('error', onError);
        socket.once('connect', () => {
          socket.off('error', onError);
          resolve(socket);
        });
      });
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  throw new Error(
    `Could not connect to mpv IPC at ${pipePath}: ${lastError?.message ?? 'unknown error'}`,
  );
}

export async function cleanupPipe(pipePath: string): Promise<void> {
  if (isWindowsNamedPipe(pipePath)) return;
  try {
    await rm(pipePath, { force: true });
  } catch {
    // The socket may never have been created; nothing to clean up.
  }
}
