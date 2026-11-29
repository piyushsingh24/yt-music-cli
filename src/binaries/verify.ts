import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { VerificationError } from '../util/errors.js';

export async function sha256File(file: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

export function parseChecksums(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const withName = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (withName) {
      const hash = withName[1];
      const name = withName[2]?.trim();
      if (hash && name) map.set(name.replace(/^\.\//, ''), hash.toLowerCase());
      continue;
    }
    const bare = /^([a-fA-F0-9]{64})$/.exec(line);
    if (bare && bare[1]) {
      map.set('', bare[1].toLowerCase());
    }
  }
  return map;
}

export function checksumFor(text: string, filename: string): string | null {
  const target = filename.toLowerCase();
  const targetBase = target.split('/').pop() ?? target;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const withName = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (withName) {
      const hash = withName[1];
      const name = withName[2]?.trim().replace(/^\.\//, '').toLowerCase();
      if (!hash || !name) continue;
      const base = name.split('/').pop() ?? name;
      if (name === target || base === targetBase) return hash.toLowerCase();
      continue;
    }
    const bare = /^([a-fA-F0-9]{64})$/.exec(line);
    if (bare && bare[1]) return bare[1].toLowerCase();
  }
  return null;
}

export async function verifySha256(
  file: string,
  expectedHex: string,
  label = file,
): Promise<string> {
  const expected = expectedHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    throw new VerificationError(`Invalid SHA-256 digest for ${label}: ${expectedHex}`);
  }
  const actual = await sha256File(file);
  if (actual !== expected) {
    throw new VerificationError(
      `SHA-256 mismatch for ${label}.`,
      `Expected ${expected} but got ${actual}. The download may be corrupted or tampered with.`,
    );
  }
  return actual;
}
