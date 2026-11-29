import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BootstrapError } from '../util/errors.js';

export interface DownloadProgress {
  received: number;
  total: number | null;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  onProgress?: (progress: DownloadProgress) => void;
}

function baseHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'yt-music-cli/0.1 (+https://github.com/)',
    ...extra,
  };
  const token = process.env.GITHUB_TOKEN;
  if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function describeHttpFailure(status: number, statusText: string, url: string): BootstrapError {
  if (status === 403 || status === 429) {
    return new BootstrapError(
      `GitHub download was rate-limited (${status} ${statusText}) for ${url}.`,
      'Set GITHUB_TOKEN to raise the API limit, or install the binary manually and add it to PATH.',
    );
  }
  return new BootstrapError(`Download failed (${status} ${statusText}) for ${url}.`);
}

export async function fetchText(url: string, options: DownloadOptions = {}): Promise<string> {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: options.signal,
    headers: baseHeaders(options.headers),
  });
  if (!response.ok) throw describeHttpFailure(response.status, response.statusText, url);
  return response.text();
}

export async function downloadFile(
  url: string,
  destination: string,
  options: DownloadOptions = {},
): Promise<void> {
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.part`;
  await rm(temporary, { force: true });

  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: options.signal,
      headers: baseHeaders(options.headers),
    });
    if (!response.ok || !response.body) {
      throw describeHttpFailure(response.status, response.statusText, url);
    }

    const lengthHeader = response.headers.get('content-length');
    const total = lengthHeader ? Number(lengthHeader) : null;
    let received = 0;

    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        options.onProgress?.({
          received,
          total: total !== null && Number.isFinite(total) ? total : null,
        });
        callback(null, chunk);
      },
    });

    const body = Readable.fromWeb(
      response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
    );
    await pipeline(body, counter, createWriteStream(temporary));
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
