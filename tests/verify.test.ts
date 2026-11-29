import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checksumFor, parseChecksums, sha256File, verifySha256 } from '../src/binaries/verify.js';
import { VerificationError } from '../src/util/errors.js';

const HASH = createHash('sha256').update('hello').digest('hex');

describe('SHA-256 verification', () => {
  it('parses SHA2-256SUMS style files', () => {
    const text = `${HASH}  yt-dlp.exe\n${'a'.repeat(64)} *other.bin\n`;
    expect(checksumFor(text, 'yt-dlp.exe')).toBe(HASH);
    expect(parseChecksums(text).get('other.bin')).toBe('a'.repeat(64));
  });

  it('parses bare checksum assets', () => {
    expect(checksumFor(`${HASH}\n`, 'anything.zip')).toBe(HASH);
  });

  it('verifies a real file digest and rejects a mismatch', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'ytm-verify-'));
    const file = path.join(directory, 'binary.exe');
    try {
      await writeFile(file, 'hello');
      expect(await sha256File(file)).toBe(HASH);
      await expect(verifySha256(file, HASH.toUpperCase())).resolves.toBe(HASH);
      await expect(verifySha256(file, '0'.repeat(64))).rejects.toBeInstanceOf(VerificationError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
