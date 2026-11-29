import { chmod, cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { execFileCapture } from '../util/exec.js';
import { which } from '../util/which.js';
import { BootstrapError, VerificationError, errorMessage } from '../util/errors.js';
import { formatBytes } from '../util/format.js';
import { downloadFile, fetchText } from './download.js';
import { checksumFor, verifySha256 } from './verify.js';
import { extractArchive, findFileRecursive } from './extract.js';
import { resolveBinDir } from './paths.js';
import { envWithBinDirs } from '../util/env.js';

export { envWithBinDirs } from '../util/env.js';

export type JsRuntimeKind = 'deno' | 'node' | 'quickjs';
export type ToolSource = 'path' | 'managed' | 'process';

export interface ResolvedTool {
  path: string;
  version: string;
  source: ToolSource;
}

export interface ResolvedJsRuntime extends ResolvedTool {
  kind: JsRuntimeKind;
}

export interface ResolvedBinaries {
  binDir: string;
  ytDlp: ResolvedTool;
  mpv: ResolvedTool;
  jsRuntime: ResolvedJsRuntime;
}

export interface BinaryManagerOptions {
  binDir?: string;
  allowDownload?: boolean;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
  digest?: string | null;
  size?: number;
}

interface GithubRelease {
  tag_name: string;
  assets: GithubAsset[];
}

type Version = readonly [number, number, number];

const MIN_DENO: Version = [2, 0, 0];
const RECOMMENDED_DENO: Version = [2, 3, 0];
const MIN_NODE: Version = [20, 0, 0];
const RECOMMENDED_NODE: Version = [22, 0, 0];
const MIN_QUICKJS = '2023-12-09';

function parseSemver(text: string): Version | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isFinite)) return null;
  return [major, minor, patch];
}

function versionGte(actual: Version, minimum: Version): boolean {
  for (let i = 0; i < 3; i += 1) {
    const a = actual[i] ?? 0;
    const b = minimum[i] ?? 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

function versionText(version: Version): string {
  return version.join('.');
}

function firstLine(text: string): string | undefined {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
}

export function jsRuntimeArgs(runtime: ResolvedJsRuntime): string[] {
  if (runtime.kind === 'deno') {
    return ['--js-runtimes', `deno:${runtime.path}`];
  }
  return ['--no-js-runtimes', '--js-runtimes', `${runtime.kind}:${runtime.path}`];
}

export class BinaryManager {
  readonly binDir: string;
  private readonly allowDownload: boolean;
  private readonly onProgress: (message: string) => void;
  private readonly signal: AbortSignal | undefined;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: BinaryManagerOptions = {}) {
    this.binDir = resolveBinDir(options.binDir);
    this.allowDownload = options.allowDownload ?? true;
    this.onProgress = options.onProgress ?? (() => undefined);
    this.signal = options.signal;
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.env = options.env ?? process.env;
  }

  async ensureBinaries(): Promise<ResolvedBinaries> {
    const partial = await this.ensureSearchBinaries();
    this.progress('Checking mpv...');
    const mpv = await this.resolveMpv();
    return { ...partial, mpv };
  }

  /** Resolve only the tools needed for searching (no mpv download). */
  async ensureSearchBinaries(): Promise<{
    binDir: string;
    ytDlp: ResolvedTool;
    jsRuntime: ResolvedJsRuntime;
  }> {
    await mkdir(this.binDir, { recursive: true });
    this.progress('Checking yt-dlp...');
    const ytDlp = await this.resolveYtDlp();
    this.progress('Checking JavaScript runtime...');
    const jsRuntime = await this.resolveJsRuntime();
    return { binDir: this.binDir, ytDlp, jsRuntime };
  }

  private progress(message: string): void {
    this.onProgress(message);
  }

  private get isWindows(): boolean {
    return this.platform === 'win32';
  }

  private managedYtDlpPath(): string {
    return path.join(this.binDir, this.isWindows ? 'yt-dlp.exe' : 'yt-dlp');
  }

  private managedDenoPath(): string {
    return path.join(this.binDir, this.isWindows ? 'deno.exe' : 'deno');
  }

  private managedMpvDir(): string {
    return path.join(this.binDir, 'mpv');
  }

  private managedMpvPath(): string {
    return path.join(this.managedMpvDir(), this.isWindows ? 'mpv.exe' : 'mpv');
  }

  private async exists(candidate: string): Promise<boolean> {
    try {
      const info = await stat(candidate);
      return info.isFile();
    } catch {
      return false;
    }
  }

  private async toolVersion(file: string, args: readonly string[] = ['--version']): Promise<string> {
    const result = await execFileCapture(file, args, {
      timeoutMs: 30_000,
      signal: this.signal,
      env: this.env,
    });
    if (result.code !== 0) {
      throw new BootstrapError(
        `Failed to run "${file} ${args.join(' ')}" (exit ${result.code ?? 'unknown'}).`,
        firstLine(result.stderr),
      );
    }
    const line = firstLine(result.stdout) ?? firstLine(result.stderr);
    if (!line) throw new BootstrapError(`Could not determine the version of ${file}.`);
    return line;
  }

  private async downloadWithProgress(
    url: string,
    destination: string,
    label: string,
  ): Promise<void> {
    let lastReported = -1;
    await downloadFile(url, destination, {
      signal: this.signal,
      onProgress: ({ received, total }) => {
        if (total && total > 0) {
          const percent = Math.floor((received / total) * 100);
          if (percent !== lastReported) {
            lastReported = percent;
            this.progress(`Downloading ${label}... ${percent}%`);
          }
        } else {
          this.progress(`Downloading ${label}... ${formatBytes(received)}`);
        }
      },
    });
    this.progress(`Downloaded ${label}.`);
  }

  private async githubLatest(repo: string): Promise<GithubRelease> {
    const text = await fetchText(`https://api.github.com/repos/${repo}/releases/latest`, {
      signal: this.signal,
      headers: { Accept: 'application/vnd.github+json' },
    });
    try {
      return JSON.parse(text) as GithubRelease;
    } catch {
      throw new BootstrapError(`GitHub returned an unreadable release response for ${repo}.`);
    }
  }

  private async assetDigest(
    asset: GithubAsset,
    release: GithubRelease,
  ): Promise<string | null> {
    if (typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')) {
      return asset.digest.slice('sha256:'.length);
    }
    const candidates = [`${asset.name}.sha256`, `${asset.name}.sha256sum`];
    for (const name of candidates) {
      const sumAsset = release.assets.find((candidate) => candidate.name === name);
      if (sumAsset) {
        const text = await fetchText(sumAsset.browser_download_url, { signal: this.signal });
        const digest = checksumFor(text, asset.name);
        if (digest) return digest;
      }
    }
    for (const suffix of ['.sha256', '.sha256sum']) {
      try {
        const text = await fetchText(`${asset.browser_download_url}${suffix}`, {
          signal: this.signal,
        });
        const digest = checksumFor(text, asset.name);
        if (digest) return digest;
      } catch {
        // No sibling checksum published; try the next convention.
      }
    }
    return null;
  }

  private async resolveYtDlp(): Promise<ResolvedTool> {
    const managed = this.managedYtDlpPath();
    if (await this.exists(managed)) {
      try {
        const version = await this.toolVersion(managed);
        return { path: managed, version, source: 'managed' };
      } catch (error) {
        if (!this.allowDownload) throw error;
        this.progress('Managed yt-dlp is not runnable; re-downloading...');
        await rm(managed, { force: true });
      }
    }

    const onPath = await which('yt-dlp', this.env, this.platform);
    if (onPath) {
      try {
        const version = await this.toolVersion(onPath);
        return { path: onPath, version, source: 'path' };
      } catch (error) {
        this.progress(`Ignoring unusable yt-dlp on PATH: ${errorMessage(error)}`);
      }
    }

    if (!this.allowDownload) {
      throw new BootstrapError(
        'yt-dlp was not found.',
        'Install yt-dlp and add it to PATH, or run "ytplay bootstrap" with network access.',
      );
    }

    const assetName = this.ytDlpAssetName();
    const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
    this.progress(`Downloading yt-dlp (${assetName})...`);
    await this.downloadWithProgress(`${base}/${assetName}`, managed, 'yt-dlp');

    try {
      const sums = await fetchText(`${base}/SHA2-256SUMS`, { signal: this.signal });
      const expected = checksumFor(sums, assetName);
      if (!expected) {
        throw new VerificationError(
          `No SHA-256 entry for ${assetName} was found in SHA2-256SUMS.`,
        );
      }
      await verifySha256(managed, expected, assetName);
    } catch (error) {
      await rm(managed, { force: true });
      throw error;
    }

    if (!this.isWindows) await chmod(managed, 0o755);
    const version = await this.toolVersion(managed);
    return { path: managed, version, source: 'managed' };
  }

  private ytDlpAssetName(): string {
    if (this.platform === 'win32') {
      return this.arch === 'arm64' ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe';
    }
    if (this.platform === 'darwin') return 'yt-dlp_macos';
    return this.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  }

  private async resolveDeno(): Promise<ResolvedJsRuntime> {
    const managed = this.managedDenoPath();
    if (await this.exists(managed)) {
      const version = await this.toolVersion(managed);
      const parsed = parseSemver(version);
      if (parsed && versionGte(parsed, MIN_DENO)) {
        this.warnIfOld(parsed, RECOMMENDED_DENO, 'Deno');
        return { kind: 'deno', path: managed, version, source: 'managed' };
      }
      if (!this.allowDownload) {
        throw new BootstrapError(
          `Deno ${version} is too old; yt-dlp requires >= ${versionText(MIN_DENO)}.`,
        );
      }
      this.progress(`Deno ${version} is too old; downloading a newer build...`);
      await rm(managed, { force: true });
    }

    const onPath = await which('deno', this.env, this.platform);
    if (onPath) {
      const version = await this.toolVersion(onPath);
      const parsed = parseSemver(version);
      if (parsed && versionGte(parsed, MIN_DENO)) {
        this.warnIfOld(parsed, RECOMMENDED_DENO, 'Deno');
        return { kind: 'deno', path: onPath, version, source: 'path' };
      }
      this.progress(`Deno on PATH is too old (${version}); ignoring it.`);
    }

    if (!this.allowDownload) {
      throw new BootstrapError('Deno was not found.');
    }

    this.progress('Downloading Deno...');
    const release = await this.githubLatest('denoland/deno');
    const target = this.denoTarget();
    const zipName = `deno-${target}.zip`;
    const asset = release.assets.find((candidate) => candidate.name === zipName);
    if (!asset) {
      throw new BootstrapError(`Deno release ${release.tag_name} does not contain ${zipName}.`);
    }
    const digest = await this.assetDigest(asset, release);
    if (!digest) {
      throw new VerificationError(
        `No SHA-256 digest is published for ${zipName}; refusing to run an unverified runtime.`,
      );
    }

    const temporaryDir = path.join(this.binDir, '.tmp-deno');
    const archive = path.join(temporaryDir, zipName);
    await rm(temporaryDir, { recursive: true, force: true });
    await mkdir(temporaryDir, { recursive: true });
    try {
      await this.downloadWithProgress(asset.browser_download_url, archive, 'Deno');
      await verifySha256(archive, digest, zipName);
      const extracted = path.join(temporaryDir, 'extracted');
      await extractArchive(archive, extracted);
      const binary = await findFileRecursive(extracted, this.isWindows ? 'deno.exe' : 'deno');
      if (!binary) throw new BootstrapError(`Could not find the Deno binary inside ${zipName}.`);
      await cp(binary, managed);
      if (!this.isWindows) await chmod(managed, 0o755);
    } finally {
      await rm(temporaryDir, { recursive: true, force: true }).catch(() => undefined);
    }

    const version = await this.toolVersion(managed);
    return { kind: 'deno', path: managed, version, source: 'managed' };
  }

  private denoTarget(): string {
    if (this.platform === 'win32') {
      return this.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    }
    if (this.platform === 'darwin') {
      return this.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
    }
    if (this.platform === 'linux') {
      return this.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
    }
    throw new BootstrapError(`Automatic Deno installation is not supported on ${this.platform}.`);
  }

  private warnIfOld(actual: Version, recommended: Version, label: string): void {
    if (!versionGte(actual, recommended)) {
      this.progress(
        `Warning: ${label} ${versionText(actual)} works, but ${versionText(recommended)}+ is recommended.`,
      );
    }
  }

  private async resolveNode(): Promise<ResolvedJsRuntime | null> {
    const current = parseSemver(process.versions.node);
    if (current && versionGte(current, MIN_NODE)) {
      this.warnIfOld(current, RECOMMENDED_NODE, 'Node.js');
      return {
        kind: 'node',
        path: process.execPath,
        version: `v${process.versions.node}`,
        source: 'process',
      };
    }

    const onPath = await which('node', this.env, this.platform);
    if (onPath) {
      try {
        const version = await this.toolVersion(onPath);
        const parsed = parseSemver(version);
        if (parsed && versionGte(parsed, MIN_NODE)) {
          this.warnIfOld(parsed, RECOMMENDED_NODE, 'Node.js');
          return { kind: 'node', path: onPath, version, source: 'path' };
        }
      } catch {
        // Fall through to QuickJS.
      }
    }
    return null;
  }

  private async resolveQuickJs(): Promise<ResolvedJsRuntime | null> {
    for (const command of ['qjs', 'quickjs', 'qjs-ng', 'quickjs-ng']) {
      const onPath = await which(command, this.env, this.platform);
      if (!onPath) continue;
      try {
        const version = await this.toolVersion(onPath);
        const date = this.parseQuickJsDate(version);
        if (date && date < MIN_QUICKJS) {
          this.progress(`QuickJS on PATH is too old (${version}); ignoring it.`);
          continue;
        }
        return { kind: 'quickjs', path: onPath, version, source: 'path' };
      } catch {
        // Try the next candidate name.
      }
    }
    return null;
  }

  private parseQuickJsDate(version: string): string | null {
    const match = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(version);
    if (!match) return null;
    const year = match[1] ?? '';
    const month = (match[2] ?? '').padStart(2, '0');
    const day = (match[3] ?? '').padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private async resolveJsRuntime(): Promise<ResolvedJsRuntime> {
    try {
      return await this.resolveDeno();
    } catch (error) {
      this.progress(`Deno is unavailable (${errorMessage(error)}).`);
    }

    const node = await this.resolveNode();
    if (node) {
      this.progress(`Falling back to Node.js for yt-dlp challenge solving (${node.version}).`);
      return node;
    }

    const quickjs = await this.resolveQuickJs();
    if (quickjs) {
      this.progress(`Falling back to QuickJS for yt-dlp challenge solving (${quickjs.version}).`);
      return quickjs;
    }

    throw new BootstrapError(
      'No supported JavaScript runtime was found for yt-dlp.',
      'Install Deno >= 2.0 (recommended), Node.js >= 20, or QuickJS >= 2023-12-09.',
    );
  }

  private async resolveMpv(): Promise<ResolvedTool> {
    const managed = this.managedMpvPath();
    if (await this.exists(managed)) {
      const version = await this.toolVersion(managed);
      return { path: managed, version, source: 'managed' };
    }

    const onPath = await which('mpv', this.env, this.platform);
    if (onPath) {
      const version = await this.toolVersion(onPath);
      return { path: onPath, version, source: 'path' };
    }

    if (this.platform !== 'win32') {
      throw new BootstrapError(
        'mpv was not found.',
        'Install mpv with your package manager and ensure it is on PATH.',
      );
    }

    if (!this.allowDownload) {
      throw new BootstrapError(
        'mpv was not found.',
        'Install mpv and add it to PATH, or run "ytplay bootstrap" with network access.',
      );
    }

    this.progress('Downloading mpv...');
    const release = await this.githubLatest('shinchiro/mpv-winbuild-cmake');
    const asset = this.selectMpvAsset(release);
    if (!asset) {
      throw new BootstrapError(
        `No compatible mpv build was found in release ${release.tag_name}.`,
      );
    }

    const digest = await this.assetDigest(asset, release);
    if (!digest) {
      throw new VerificationError(
        `No SHA-256 digest is published for ${asset.name}; refusing to run an unverified player.`,
      );
    }

    const temporaryDir = path.join(this.binDir, '.tmp-mpv');
    const archive = path.join(temporaryDir, asset.name);
    await rm(temporaryDir, { recursive: true, force: true });
    await mkdir(temporaryDir, { recursive: true });
    try {
      await this.downloadWithProgress(asset.browser_download_url, archive, 'mpv');
      await verifySha256(archive, digest, asset.name);
      const extracted = path.join(temporaryDir, 'extracted');
      await extractArchive(archive, extracted);
      const binary = await findFileRecursive(extracted, this.isWindows ? 'mpv.exe' : 'mpv');
      if (!binary) throw new BootstrapError(`Could not find mpv.exe inside ${asset.name}.`);
      const sourceDir = path.dirname(binary);
      await rm(this.managedMpvDir(), { recursive: true, force: true });
      await cp(sourceDir, this.managedMpvDir(), { recursive: true });
    } finally {
      await rm(temporaryDir, { recursive: true, force: true }).catch(() => undefined);
    }

    const version = await this.toolVersion(this.managedMpvPath());
    return { path: this.managedMpvPath(), version, source: 'managed' };
  }

  private selectMpvAsset(release: GithubRelease): GithubAsset | null {
    const archToken = this.arch === 'arm64' ? 'aarch64' : this.arch === 'ia32' ? 'i686' : 'x86_64';
    const prefix = `mpv-${archToken}-`;
    const candidates = release.assets.filter(
      (asset) =>
        asset.name.startsWith(prefix) &&
        asset.name.endsWith('.7z') &&
        !asset.name.startsWith('mpv-dev') &&
        !asset.name.includes('-v3-'),
    );
    return candidates[0] ?? null;
  }
}
