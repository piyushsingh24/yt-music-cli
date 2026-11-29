import type { AppConfig } from '../types.js';
import {
  jsRuntimeArgs,
  type ResolvedBinaries,
  type ResolvedJsRuntime,
  type ResolvedTool,
} from '../binaries/BinaryManager.js';
import { BinaryManager } from '../binaries/BinaryManager.js';
import { SearchProvider } from '../search/SearchProvider.js';
import { MpvController } from '../mpv/MpvController.js';
import { Player } from '../player/Player.js';

export type ProgressReporter = (message: string) => void;

function buildSearchProvider(
  tools: { ytDlp: ResolvedTool; jsRuntime: ResolvedJsRuntime },
  config: AppConfig,
  onLog: (line: string) => void,
): SearchProvider {
  return new SearchProvider({
    ytDlpPath: tools.ytDlp.path,
    jsRuntimeArgs: jsRuntimeArgs(tools.jsRuntime),
    cookiesFromBrowser: config.cookiesFromBrowser,
    musicSearchMode: config.musicSearchMode,
    remoteComponents: config.remoteComponents,
    onLog,
  });
}

function makeManager(config: AppConfig, onProgress: ProgressReporter): BinaryManager {
  return new BinaryManager({
    binDir: config.binDir,
    allowDownload: config.allowBootstrap,
    onProgress,
  });
}

export interface SearchService {
  binaries: ResolvedBinaries;
  search: SearchProvider;
}

export async function createSearchService(
  config: AppConfig,
  onProgress: ProgressReporter,
): Promise<SearchService> {
  const manager = makeManager(config, onProgress);
  const partial = await manager.ensureSearchBinaries();
  const search = buildSearchProvider(partial, config, (line) => {
    if (config.verbose) process.stderr.write(`[yt-dlp] ${line}\n`);
  });
  return { binaries: partial as ResolvedBinaries, search };
}

export interface PlayerServices extends SearchService {
  controller: MpvController;
  player: Player;
}

export async function createPlayerServices(
  config: AppConfig,
  onProgress: ProgressReporter,
): Promise<PlayerServices> {
  const manager = makeManager(config, onProgress);
  const binaries = await manager.ensureBinaries();
  const search = buildSearchProvider(binaries, config, (line) => {
    if (config.verbose) process.stderr.write(`[yt-dlp] ${line}\n`);
  });

  const controller = new MpvController({
    mpvPath: binaries.mpv.path,
    binDir: binaries.binDir,
    audioOnly: config.audioOnly,
    cookiesFromBrowser: config.cookiesFromBrowser,
    ytdlPath: binaries.ytDlp.path,
    logLevel: config.verbose ? 'info' : 'warn',
  });
  controller.on('log', (line: string) => {
    if (config.verbose) process.stderr.write(`[mpv] ${line}\n`);
  });
  await controller.start();

  const player = new Player({ controller, autoplay: true });
  return { binaries, search, controller, player };
}
