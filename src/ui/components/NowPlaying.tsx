import React from 'react';
import { Box, Text } from 'ink';
import type { AppSnapshot } from '../../app/AppController.js';
import { formatDuration, progressBar, truncate } from '../../util/format.js';

export function NowPlaying({ snapshot, width }: { snapshot: AppSnapshot; width: number }) {
  const { current, playback, statusMessage, error, hint } = snapshot;
  const barWidth = Math.max(8, Math.min(36, width - 30));
  const duration = playback.duration ?? current?.duration ?? null;
  const stateIcon = playback.paused ? '||' : playback.status === 'loading' ? '..' : '>';
  const stateColor =
    playback.status === 'error'
      ? 'red'
      : playback.paused
        ? 'yellow'
        : playback.status === 'idle' || playback.status === 'stopped'
          ? 'gray'
          : 'green';

  return (
    <Box marginTop={1} flexDirection="column">
      <Text bold color="cyan">
        Now Playing
      </Text>
      {current ? (
        <>
          <Text wrap="truncate">
            <Text color={stateColor}>{stateIcon} </Text>
            {truncate(current.title, Math.max(10, width - 6))}
          </Text>
          <Text dimColor>
            {formatDuration(playback.position)} / {formatDuration(duration)}  {progressBar(playback.position, duration, barWidth)}  vol {Math.round(playback.volume)}%
          </Text>
        </>
      ) : (
        <Text dimColor>Nothing playing. Search and press Enter.</Text>
      )}
      {error ? (
        <Text color="red" wrap="wrap">
          ! {error}
        </Text>
      ) : null}
      {hint ? (
        <Text dimColor wrap="wrap">
          {' '}
          {hint}
        </Text>
      ) : null}
      {statusMessage ? <Text dimColor>{statusMessage}</Text> : null}
    </Box>
  );
}
