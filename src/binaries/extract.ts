import { spawn } from 'node:child_process';
import { readdir, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BootstrapError } from '../util/errors.js';

const require = createRequire(import.meta.url);
let cachedSevenZip: string | null = null;

export function sevenZipPath(): string {
  if (cachedSevenZip) return cachedSevenZip;
  const module = require('7zip-bin') as { path7za?: string };
  if (!module.path7za) {
    throw new BootstrapError('The bundled 7-Zip binary could not be located.');
  }
  cachedSevenZip = module.path7za;
  return cachedSevenZip;
}

export async function extractArchive(archive: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  const executable = sevenZipPath();
  const args = ['x', archive, `-o${destination}`, '-y', '-bso0', '-bsp0'];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        reject(
          new BootstrapError(
            `Failed to extract ${path.basename(archive)} (7z exit ${code}).`,
            stderr.trim() || undefined,
          ),
        );
      }
    });
  });
}

export async function findFileRecursive(root: string, filename: string): Promise<string | null> {
  const wanted = filename.toLowerCase();
  const queue: string[] = [root];
  while (queue.length > 0) {
    const directory = queue.shift();
    if (!directory) break;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === wanted) return full;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) queue.push(path.join(directory, entry.name));
    }
  }
  return null;
}
