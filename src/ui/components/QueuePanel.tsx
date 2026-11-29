import React from 'react';
import { Box, Text } from 'ink';
import type { QueueEntry } from '../../player/Queue.js';
import { formatDuration, truncate } from '../../util/format.js';

export function QueuePanel({
  queue,
  currentIndex,
  cursor,
  start,
  width,
}: {
  queue: readonly QueueEntry[];
  currentIndex: number;
  cursor: number;
  start: number;
  width: number;
}) {
  if (queue.length === 0) {
    return (
      <Box marginTop={1}>
        <Text dimColor>Queue empty.</Text>
      </Box>
    );
  }

  return (
    <Box marginTop={1} flexDirection="column">
      <Text bold color="cyan">
        Queue ({queue.length})
      </Text>
      {queue.map((entry, offset) => {
        const index = start + offset;
        const isCurrent = index === currentIndex;
        const isCursor = index === cursor;
        const marker = entry.failed ? 'x' : isCurrent ? '>' : isCursor ? '*' : ' ';
        const color = entry.failed ? 'red' : isCurrent ? 'green' : isCursor ? 'cyan' : undefined;
        const line = `${marker} ${index + 1}. ${truncate(entry.track.title, Math.max(10, width - 24))}  ${formatDuration(entry.track.duration)}`;
        return (
          <Text key={`${entry.track.id}-${index}`} color={color} wrap="truncate">
            {line}
          </Text>
        );
      })}
    </Box>
  );
}
