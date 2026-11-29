import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BinaryManager } from '../../src/binaries/BinaryManager.js';
import { SearchProvider } from '../../src/search/SearchProvider.js';
import { MpvController } from '../../src/mpv/MpvController.js';

const binDir = path.resolve(process.cwd(), 'bin');
const hasBinaries =
  existsSync(path.join(binDir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')) &&
  existsSync(path.join(binDir, 'mpv', process.platform === 'win32' ? 'mpv.exe' : 'mpv'));

describe.skipIf(!hasBinaries || process.env.YTM_RUN_INTEGRATION !== '1')(
  'OS-level integration smoke',
  () => {
    it('resolves real binaries, talks JSON IPC to mpv, and parses yt-dlp NDJSON', async () => {
      const manager = new BinaryManager({ binDir, allowDownload: false });
      const binaries = await manager.ensureBinaries();

      const controller = new MpvController({
        mpvPath: binaries.mpv.path,
        binDir: binaries.binDir,
      });
      try {
        await controller.start();
        await expect(controller.getProperty('idle-active')).resolves.toBeTypeOf('boolean');
        await expect(controller.command('get_property', ['mpv-version'])).resolves.toBeTypeOf(
          'string',
        );
      } finally {
        await controller.shutdown();
      }

      const search = new SearchProvider({
        ytDlpPath: binaries.ytDlp.path,
        timeoutMs: 60_000,
      });
      const result = await search.search({
        query: 'yt-dlp test video',
        limit: 1,
        source: 'youtube',
      });
      expect(result.tracks.length).toBeGreaterThan(0);
      expect(result.tracks[0]?.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    });
  },
);
