import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function projectRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..');
}

export function resolveBinDir(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return path.resolve(explicit);
  const fromEnv = process.env.YTM_BIN_DIR;
  if (fromEnv && fromEnv.trim().length > 0) return path.resolve(fromEnv);
  return path.join(projectRoot(), 'bin');
}
