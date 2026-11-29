import type { SortKey, Track } from '../types.js';

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

export function sortTracks(tracks: readonly Track[], sort: SortKey): Track[] {
  if (sort === 'relevance') return [...tracks];
  const copy = [...tracks];
  switch (sort) {
    case 'views':
      copy.sort((a, b) => compareNullableDesc(a.viewCount, b.viewCount));
      break;
    case 'date':
      copy.sort((a, b) => {
        if (a.uploadDate === null && b.uploadDate === null) return 0;
        if (a.uploadDate === null) return 1;
        if (b.uploadDate === null) return -1;
        return b.uploadDate.localeCompare(a.uploadDate);
      });
      break;
    case 'duration':
      copy.sort((a, b) => compareNullableAsc(a.duration, b.duration));
      break;
    case 'title':
      copy.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
      break;
    default:
      break;
  }
  return copy;
}
