import path from 'node:path';

export function envWithBinDirs(
  binDir: string,
  extraDirs: string[] = [],
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === 'PATH') ?? 'PATH';
  const parts = [binDir, ...extraDirs, env[key] ?? ''].filter((part) => part.length > 0);
  env[key] = parts.join(path.delimiter);
  return env;
}
