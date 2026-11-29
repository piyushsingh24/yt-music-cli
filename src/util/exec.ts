import { spawn } from 'node:child_process';
import { LineBuffer } from './linebuffer.js';

export interface ExecResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  input?: string;
  maxBuffer?: number;
}

export interface StreamingExecOptions extends ExecOptions {
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;

export function execFileCapture(
  file: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  return execFileStreaming(file, args, options);
}

export function execFileStreaming(
  file: string,
  args: readonly string[],
  options: StreamingExecOptions = {},
): Promise<ExecResult> {
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  return new Promise<ExecResult>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let stdout = '';
    let stderr = '';
    const stdoutLines = new LineBuffer();
    const stderrLines = new LineBuffer();

    const child = spawn(file, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const cleanup = (): void => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onAbort = (): void => {
      child.kill();
      finish(() => reject(new Error(`Command aborted: ${file}`)));
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        finish(() => reject(new Error(`Command timed out after ${options.timeoutMs}ms: ${file}`)));
      }, options.timeoutMs);
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < maxBuffer) stdout += chunk;
      for (const line of stdoutLines.push(chunk)) options.onStdoutLine?.(line);
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < maxBuffer) stderr += chunk;
      for (const line of stderrLines.push(chunk)) options.onStderrLine?.(line);
    });

    child.on('error', (error) => finish(() => reject(error)));
    child.on('close', (code, signal) => {
      for (const line of stdoutLines.flush()) options.onStdoutLine?.(line);
      for (const line of stderrLines.flush()) options.onStderrLine?.(line);
      finish(() => resolve({ code, signal, stdout, stderr }));
    });

    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}
