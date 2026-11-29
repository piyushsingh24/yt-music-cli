import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { PlaybackState } from '../src/types.js';
import { EMPTY_PLAYBACK } from '../src/types.js';
import type { MpvController, EndFileInfo } from '../src/mpv/MpvController.js';
import { Player } from '../src/player/Player.js';
import type { Track } from '../src/types.js';
import type { LoadFileOptions } from '../src/mpv/loadfile.js';

class FakeController extends EventEmitter {
  readonly loaded: string[] = [];
  stopped = 0;

  state(): PlaybackState {
    return { ...EMPTY_PLAYBACK, volume: 100 };
  }

  async loadFile(url: string, _options: LoadFileOptions): Promise<void> {
    this.loaded.push(url);
  }

  async stop(): Promise<void> {
    this.stopped += 1;
  }

  async togglePause(): Promise<void> {}
  async seekBy(): Promise<void> {}
  async setVolume(): Promise<void> {}
}

function track(id: string): Track {
  return {
    id,
    title: `Track ${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    webpageUrl: `https://www.youtube.com/watch?v=${id}`,
    duration: 100,
    uploader: null,
    channel: null,
    description: null,
    uploadDate: null,
    viewCount: null,
    likeCount: null,
    commentCount: null,
    thumbnail: null,
    source: 'youtube',
    isLive: false,
  };
}

function endFile(reason: string, error?: string): EndFileInfo {
  return {
    reason,
    error,
    raw: { event: 'end-file', reason, ...(error ? { error } : {}) },
  };
}

function setup(autoplay: boolean, count = 2) {
  const fake = new FakeController();
  const player = new Player({ controller: fake as unknown as MpvController, autoplay });
  return { fake, player };
}

async function seed(fake: FakeController, player: Player, count: number): Promise<void> {
  await player.playNow(track('aaaaaaaaaaa'));
  for (let index = 1; index < count; index += 1) {
    await player.enqueue(track(`${index}bbbbbbbbb`.slice(0, 11)));
  }
  fake.emit('file-loaded', { event: 'file-loaded' });
  fake.loaded.length = 0;
}

describe('Player end-file reason handling', () => {
  it('eof advances the queue when autoplay is enabled', async () => {
    const { fake, player } = setup(true);
    await seed(fake, player, 2);
    let ended = 0;
    player.on('ended', () => {
      ended += 1;
    });

    fake.emit('end-file', endFile('eof'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fake.loaded).toHaveLength(1);
    expect(fake.loaded[0]).toContain('1bbbbbbbbb');
    expect(ended).toBe(0);
  });

  it('eof stops without advancing when autoplay is disabled', async () => {
    const { fake, player } = setup(false);
    await seed(fake, player, 2);
    let ended = 0;
    player.on('ended', () => {
      ended += 1;
    });

    fake.emit('end-file', endFile('eof'));
    expect(fake.loaded).toHaveLength(0);
    expect(ended).toBe(1);
  });

  it('error marks the track failed and keeps mpv idle without autoplay', async () => {
    const { fake, player } = setup(false);
    await seed(fake, player, 2);
    const errors: string[] = [];
    player.on('track-error', ({ error }) => errors.push(String(error)));

    fake.emit('end-file', endFile('error', 'Failed to open'));
    expect(errors).toEqual(['Failed to open']);
    expect(fake.loaded).toHaveLength(0);
    expect(player.snapshot.queue[0]?.failed).toBe(true);
  });

  it('error advances to the next healthy track with autoplay', async () => {
    const { fake, player } = setup(true);
    await seed(fake, player, 2);

    fake.emit('end-file', endFile('error', '404'));
    await new Promise((resolve) => setTimeout(resolve, 350));

    expect(fake.loaded).toHaveLength(1);
    expect(fake.loaded[0]).toContain('1bbbbbbbbb');
  });

  it('stop does not advance the app queue', async () => {
    const { fake, player } = setup(true);
    await seed(fake, player, 2);
    let stopped = 0;
    player.on('stopped', () => {
      stopped += 1;
    });

    fake.emit('end-file', endFile('stop'));
    expect(stopped).toBe(1);
    expect(fake.loaded).toHaveLength(0);
  });

  it('quit emits a quit event and leaves mpv cleanup to the controller', async () => {
    const { fake, player } = setup(true);
    await seed(fake, player, 2);
    let quit = 0;
    player.on('quit', () => {
      quit += 1;
    });

    fake.emit('end-file', endFile('quit'));
    expect(quit).toBe(1);
    expect(fake.loaded).toHaveLength(0);
  });

  it('redirect waits for the resolved entry instead of advancing', async () => {
    const { fake, player } = setup(true);
    await seed(fake, player, 2);
    let redirects = 0;
    player.on('redirect', () => {
      redirects += 1;
    });

    fake.emit('end-file', endFile('redirect'));
    expect(redirects).toBe(1);
    expect(fake.loaded).toHaveLength(0);
  });
});
