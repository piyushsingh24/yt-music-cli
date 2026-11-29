import { Duplex } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { IpcClient } from '../src/mpv/IpcClient.js';
import { encodeMessage } from '../src/mpv/protocol.js';

class FakeDuplex extends Duplex {
  readonly written: string[] = [];

  override _read(): void {
    // No backpressure needed in tests.
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.written.push(chunk.toString());
    callback();
  }

  receive(data: string): void {
    this.push(data);
  }
}

function reply(requestId: number, data: unknown, error = 'success'): string {
  return `${JSON.stringify({ error, request_id: requestId, data })}\n`;
}

describe('mpv JSON IPC framing and correlation', () => {
  it('serializes commands as minified, newline-terminated JSON', () => {
    const line = encodeMessage({ command: ['get_property', 'volume'], request_id: 7 });
    expect(line).toBe('{"command":["get_property","volume"],"request_id":7}\n');
    const escaped = encodeMessage({ command: ['show-text', 'a\nb'] });
    expect(escaped).toBe('{"command":["show-text","a\\nb"]}\n');
    expect(escaped.slice(0, -1)).not.toContain('\n');
  });

  it('correlates replies by request_id', async () => {
    const stream = new FakeDuplex();
    const client = new IpcClient(stream, { defaultTimeoutMs: 1_000 });

    const first = client.command('get_property', ['volume']);
    const second = client.command('get_property', ['duration']);

    expect(stream.written[0]).toBe(
      '{"command":["get_property","volume"],"request_id":1}\n',
    );
    expect(stream.written[1]).toBe(
      '{"command":["get_property","duration"],"request_id":2}\n',
    );

    stream.receive(reply(2, 42));
    stream.receive(reply(1, 100));

    await expect(first).resolves.toBe(100);
    await expect(second).resolves.toBe(42);
    client.close();
  });

  it('reassembles replies split across chunks', async () => {
    const stream = new FakeDuplex();
    const client = new IpcClient(stream, { defaultTimeoutMs: 1_000 });
    const pending = client.command('get_property', ['pause']);

    stream.receive('{"error":"success","req');
    stream.receive('uest_id":1,"data":false}\n');

    await expect(pending).resolves.toBe(false);
    client.close();
  });

  it('routes events separately and handles unindexed replies', async () => {
    const stream = new FakeDuplex();
    const client = new IpcClient(stream, { defaultTimeoutMs: 1_000 });
    const events: string[] = [];
    const unindexed: number[] = [];
    client.on('event', (event) => events.push(String(event.event)));
    client.on('unindexed', () => unindexed.push(1));

    stream.receive('{"event":"end-file","reason":"eof"}\n');
    stream.receive('{"error":"success","request_id":0,"data":null}\n');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events).toEqual(['end-file']);
    expect(unindexed).toEqual([1]);
    client.close();
  });

  it('rejects failed commands with the mpv error text', async () => {
    const stream = new FakeDuplex();
    const client = new IpcClient(stream, { defaultTimeoutMs: 1_000 });
    const pending = client.command('loadfile', ['bad-url']);
    stream.receive(reply(1, null, 'property unavailable'));
    await expect(pending).rejects.toThrow(/property unavailable/);
    client.close();
  });
});
