import { access } from 'node:fs/promises';
import path from 'node:path';

function pathValue(env: NodeJS.ProcessEnv): string {
  return env.PATH ?? env.Path ?? env.path ?? '';
}

async function exists(candidate: string): Promise<boolean> {
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves an executable the way a shell would, honoring PATHEXT on Windows.
 */
export async function which(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (path.isAbsolute(command) && (await exists(command))) return command;

  const isWindows = platform === 'win32';
  const extensions = isWindows
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  const hasExtension = path.extname(command).length > 0;
  const names = new Set<string>();
  if (hasExtension || !isWindows) {
    names.add(command);
  } else {
    for (const extension of extensions) {
      names.add(command + extension);
      names.add(command + extension.toLowerCase());
    }
    names.add(command);
  }

  for (const directory of pathValue(env).split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) {
      const candidate = path.join(directory, name);
      if (await exists(candidate)) return candidate;
    }
  }
  return null;
}
