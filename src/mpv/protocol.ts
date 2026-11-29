export type MpvCommandArg = string | number | boolean;

export interface MpvCommandMessage {
  command: [string, ...MpvCommandArg[]];
  request_id: number;
}

export interface MpvReply {
  error: string;
  request_id: number;
  data?: unknown;
}

export interface MpvEvent {
  event: string;
  request_id?: number;
  [key: string]: unknown;
}

export type MpvIncoming = MpvReply | MpvEvent;

export function isMpvEvent(message: MpvIncoming): message is MpvEvent {
  return typeof (message as MpvEvent).event === 'string';
}

/**
 * mpv's JSON IPC is newline-delimited. A literal newline inside a message
 * would split it, so refuse to serialize payloads that somehow contain one.
 */
export function encodeMessage(message: unknown): string {
  const json = JSON.stringify(message);
  if (json.includes('\n')) {
    throw new Error('mpv IPC payload must not contain a literal newline.');
  }
  return `${json}\n`;
}

export function decodeLine(line: string): MpvIncoming | null {
  try {
    const value: unknown = JSON.parse(line);
    if (!value || typeof value !== 'object') return null;
    return value as MpvIncoming;
  } catch {
    return null;
  }
}
