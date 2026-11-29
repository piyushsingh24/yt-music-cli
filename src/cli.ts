import { Command, Option } from 'commander';
import { createConfig, type ConfigOverrides } from './config.js';
import { VERSION } from './version.js';
import type { AppConfig, SortKey, SourceKind, Track } from './types.js';
import { runInteractive } from './interactive.js';
import { createPlayerServices, createSearchService, type ProgressReporter } from './app/headless.js';
import { resolveTrack } from './app/resolve.js';
import { BinaryManager, jsRuntimeArgs } from './binaries/BinaryManager.js';
import { sevenZipPath } from './binaries/extract.js';
import { formatCount, formatDuration, truncate } from './util/format.js';
import { errorHint, errorMessage } from './util/errors.js';

interface GlobalOptions {
  binDir?: string;
  cookiesFromBrowser?: string;
  musicSearchMode?: 'url' | 'prefix' | 'auto';
  remoteComponents?: string;
  bootstrap?: boolean;
  video?: boolean;
  searchLimit?: string;
  verbose?: boolean;
}

function configFrom(
  global: GlobalOptions,
  overrides: Partial<ConfigOverrides> = {},
): AppConfig {
  return createConfig({
    binDir: global.binDir,
    allowBootstrap: global.bootstrap !== false,
    cookiesFromBrowser: global.cookiesFromBrowser ?? null,
    musicSearchMode: global.musicSearchMode ?? 'url',
    remoteComponents: global.remoteComponents ?? null,
    searchLimit: Number(global.searchLimit ?? 10),
    audioOnly: !global.video,
    verbose: Boolean(global.verbose),
    ...overrides,
  });
}

function makeProgress(): ProgressReporter {
  let showingPercent = false;
  return (message) => {
    const isPercent =
      /\.\.\. \d+%$/.test(message) || /\.\.\. [\d.]+ (B|KiB|MiB|GiB)$/.test(message);
    if (process.stderr.isTTY) {
      if (isPercent) {
        process.stderr.write(`\r${message.padEnd(72).slice(0, 72)}`);
      } else {
        if (showingPercent) process.stderr.write('\n');
        process.stderr.write(`${message}\n`);
      }
    } else if (!isPercent) {
      process.stderr.write(`${message}\n`);
    }
    showingPercent = isPercent;
  };
}

function printTrackHeader(): void {
  process.stdout.write(
    `${'#'.padStart(2)}  ${'TIME'.padStart(7)}  ${'VIEWS'.padStart(7)}  ${'UPLOADER'.padEnd(18)}  TITLE\n`,
  );
}

function printTrackRow(index: number, track: Track): void {
  const columns = [
    String(index).padStart(2),
    formatDuration(track.duration).padStart(7),
    formatCount(track.viewCount).padStart(7),
    truncate(track.uploader ?? track.channel ?? '-', 18).padEnd(18),
    truncate(track.title, 64),
  ];
  process.stdout.write(`${columns.join('  ')}\n`);
}

function reportError(error: unknown): void {
  process.stderr.write(`${errorMessage(error)}\n`);
  const hint = errorHint(error);
  if (hint) process.stderr.write(`${hint}\n`);
  process.exitCode = 1;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const program = new Command();

  program
    .name('ytplay')
    .description('Terminal YouTube / YouTube Music player backed by yt-dlp and mpv')
    .version(VERSION)
    .option('--bin-dir <dir>', 'Directory for downloaded binaries (default: ./bin)')
    .option('--cookies-from-browser <browser>', 'Forward browser cookies to yt-dlp')
    .addOption(
      new Option('--music-search-mode <mode>', 'How to search YouTube Music')
        .choices(['url', 'prefix', 'auto'])
        .default('url'),
    )
    .option('--remote-components <component>', 'Allow a remote yt-dlp component, e.g. ejs:github')
    .option('--no-bootstrap', 'Do not download missing binaries')
    .option('--video', 'Allow video output (default is audio only)')
    .option('--search-limit <n>', 'Default number of search results', '10')
    .option('--verbose', 'Print yt-dlp and mpv logs');

  program
    .command('search <query>')
    .description('Search YouTube or YouTube Music and print results')
    .addOption(
      new Option('-s, --sort <key>', 'Client-side sort key')
        .choices(['relevance', 'views', 'date', 'duration', 'title'])
        .default('relevance'),
    )
    .option('-l, --limit <n>', 'Number of results', (value) => Number.parseInt(value, 10), 10)
    .option('--music', 'Search YouTube Music')
    .option('--json', 'Print results as JSON')
    .action(
      async (
        query: string,
        local: { limit: number; music?: boolean; json?: boolean; sort: string },
        command: Command,
      ) => {
        const config = configFrom(command.opts<GlobalOptions>(), { searchLimit: local.limit });
        try {
          const { search } = await createSearchService(config, makeProgress());
          const source: SourceKind = local.music ? 'youtube-music' : 'youtube';
          const result = await search.search({
            query,
            limit: local.limit,
            source,
            sort: local.sort as SortKey,
          });
          if (local.json) {
            process.stdout.write(`${JSON.stringify(result.tracks, null, 2)}\n`);
          } else {
            printTrackHeader();
            result.tracks.forEach((track, index) => printTrackRow(index + 1, track));
          }
        } catch (error) {
          reportError(error);
        }
      },
    );

  program
    .command('play <target>')
    .description('Play a video by URL, 11-character id, or search query')
    .option('-l, --limit <n>', 'Search result count for queries', (value) => Number.parseInt(value, 10), 1)
    .option('--music', 'Treat queries as YouTube Music searches')
    .option('--start <seconds>', 'Start playback at this position', (value) => Number.parseFloat(value))
    .action(
      async (
        target: string,
        local: { limit: number; music?: boolean; start?: number },
        command: Command,
      ) => {
        const config = configFrom(command.opts<GlobalOptions>(), { searchLimit: local.limit });
        let services: Awaited<ReturnType<typeof createPlayerServices>> | null = null;
        try {
          services = await createPlayerServices(config, makeProgress());
          const source: SourceKind = local.music ? 'youtube-music' : 'youtube';
          const track = await resolveTrack(services.search, target, source, local.limit);

          let finished = false;
          const done = new Promise<void>((resolve) => {
            const finish = (): void => {
              if (finished) return;
              finished = true;
              resolve();
            };
            services?.player.once('ended', finish);
            services?.player.once('end-of-queue', finish);
            services?.player.once('queue-exhausted', finish);
            services?.player.once('player-exit', finish);
            services?.player.once('track-error', finish);
          });

          const onSignal = (): void => {
            void services?.controller.shutdown().finally(() => process.exit(130));
          };
          process.once('SIGINT', onSignal);
          process.once('SIGTERM', onSignal);

          try {
            process.stdout.write(`Playing: ${track.title}\n  ${track.webpageUrl}\n`);
            await services.player.playNow(
              track,
              local.start !== undefined ? { start: local.start } : {},
            );
            await done;
          } finally {
            process.off('SIGINT', onSignal);
            process.off('SIGTERM', onSignal);
          }
        } catch (error) {
          reportError(error);
        } finally {
          await services?.controller.shutdown();
        }
      },
    );

  program
    .command('doctor')
    .description('Check binary availability, versions, and checksums')
    .option('--download', 'Download missing binaries before reporting')
    .action(async (local: { download?: boolean }, command: Command) => {
      const config = configFrom(command.opts<GlobalOptions>(), {
        allowBootstrap: Boolean(local.download),
      });
      const manager = new BinaryManager({
        binDir: config.binDir,
        allowDownload: config.allowBootstrap,
        onProgress: makeProgress(),
      });
      try {
        const binaries = await manager.ensureBinaries();
        process.stdout.write(`bin dir: ${binaries.binDir}\n`);
        process.stdout.write(`platform: ${process.platform}/${process.arch}\n`);
        process.stdout.write(`yt-dlp:   ${binaries.ytDlp.version}  ${binaries.ytDlp.path}\n`);
        process.stdout.write(`mpv:      ${binaries.mpv.version}  ${binaries.mpv.path}\n`);
        process.stdout.write(
          `runtime:  ${binaries.jsRuntime.kind} ${binaries.jsRuntime.version}  ${binaries.jsRuntime.path}\n`,
        );
        process.stdout.write(`7z:       ${sevenZipPath()}\n`);
        process.stdout.write(`runtime args: ${jsRuntimeArgs(binaries.jsRuntime).join(' ')}\n`);
      } catch (error) {
        reportError(error);
      }
    });

  program
    .command('bootstrap')
    .description('Download and verify yt-dlp, mpv, and a JavaScript runtime')
    .action(async (_local: unknown, command: Command) => {
      const config = configFrom(command.opts<GlobalOptions>(), { allowBootstrap: true });
      const manager = new BinaryManager({
        binDir: config.binDir,
        allowDownload: true,
        onProgress: makeProgress(),
      });
      try {
        const binaries = await manager.ensureBinaries();
        process.stdout.write('Ready.\n');
        process.stdout.write(`  yt-dlp: ${binaries.ytDlp.path}\n`);
        process.stdout.write(`  mpv:    ${binaries.mpv.path}\n`);
        process.stdout.write(`  js:     ${binaries.jsRuntime.kind} at ${binaries.jsRuntime.path}\n`);
      } catch (error) {
        reportError(error);
      }
    });

  program.action(async () => {
    const config = configFrom(program.opts<GlobalOptions>());
    process.exitCode = await runInteractive(config);
  });

  await program.parseAsync(argv);
  const code = process.exitCode;
  return typeof code === 'number' ? code : Number(code ?? 0);
}
