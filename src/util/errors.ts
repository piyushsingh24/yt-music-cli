export class AppError extends Error {
  readonly hint?: string;
  override readonly cause?: unknown;

  constructor(message: string, hint?: string, cause?: unknown) {
    super(message);
    this.name = new.target.name;
    this.hint = hint;
    this.cause = cause;
  }
}

export class BootstrapError extends AppError {}

export class VerificationError extends BootstrapError {}

export class SearchError extends AppError {}

export class MpvError extends AppError {}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function errorHint(error: unknown): string | undefined {
  if (error instanceof AppError) return error.hint;
  return undefined;
}
