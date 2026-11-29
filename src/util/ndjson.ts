import { LineBuffer } from './linebuffer.js';

export interface NdjsonParseError {
  line: number;
  message: string;
  raw: string;
}

export function tryParseJson(line: string): unknown | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

export function parseNdjsonText(text: string): {
  values: unknown[];
  errors: NdjsonParseError[];
} {
  const values: unknown[] = [];
  const errors: NdjsonParseError[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    try {
      values.push(JSON.parse(trimmed) as unknown);
    } catch (error) {
      errors.push({
        line: i + 1,
        message: error instanceof Error ? error.message : String(error),
        raw,
      });
    }
  }
  return { values, errors };
}

/**
 * Incrementally parses newline-delimited JSON, silently skipping malformed
 * lines. yt-dlp can emit warnings/partial output even with --quiet, so callers
 * must tolerate junk lines instead of aborting the whole search.
 */
export async function* parseNdjson(
  stream: AsyncIterable<Buffer | string>,
): AsyncGenerator<unknown> {
  const lines = new LineBuffer();
  for await (const chunk of stream) {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (const line of lines.push(text)) {
      const value = tryParseJson(line);
      if (value !== undefined) yield value;
    }
  }
  for (const line of lines.flush()) {
    const value = tryParseJson(line);
    if (value !== undefined) yield value;
  }
}
