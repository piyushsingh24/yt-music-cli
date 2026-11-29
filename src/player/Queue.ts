import type { Track } from '../types.js';

export interface QueueEntry {
  track: Track;
  failed: boolean;
}

export class Queue {
  private items: QueueEntry[] = [];
  private index = -1;

  get length(): number {
    return this.items.length;
  }

  get currentIndex(): number {
    return this.index;
  }

  get entries(): readonly QueueEntry[] {
    return this.items;
  }

  get current(): QueueEntry | null {
    return this.items[this.index] ?? null;
  }

  get currentTrack(): Track | null {
    return this.current?.track ?? null;
  }

  add(track: Track, position: 'end' | 'next' = 'end'): number {
    const entry: QueueEntry = { track, failed: false };
    if (position === 'next' && this.index >= 0) {
      const insertAt = this.index + 1;
      this.items.splice(insertAt, 0, entry);
      return insertAt;
    }
    this.items.push(entry);
    return this.items.length - 1;
  }

  addMany(tracks: readonly Track[]): void {
    for (const track of tracks) this.items.push({ track, failed: false });
  }

  setCurrent(index: number): QueueEntry | null {
    if (index < 0 || index >= this.items.length) return null;
    this.index = index;
    return this.items[index] ?? null;
  }

  indexOfTrack(id: string): number {
    return this.items.findIndex((entry) => entry.track.id === id);
  }

  next(): QueueEntry | null {
    if (this.index + 1 >= this.items.length) return null;
    this.index += 1;
    return this.items[this.index] ?? null;
  }

  previous(): QueueEntry | null {
    if (this.index - 1 < 0) return null;
    this.index -= 1;
    return this.items[this.index] ?? null;
  }

  markFailed(index: number, failed = true): void {
    const entry = this.items[index];
    if (entry) entry.failed = failed;
  }

  remove(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    this.items.splice(index, 1);
    if (this.items.length === 0) {
      this.index = -1;
    } else if (index < this.index) {
      this.index -= 1;
    } else if (index === this.index) {
      this.index = Math.min(this.index, this.items.length - 1);
    }
  }

  clear(): void {
    this.items = [];
    this.index = -1;
  }

  allFailed(): boolean {
    return this.items.length > 0 && this.items.every((entry) => entry.failed);
  }
}
