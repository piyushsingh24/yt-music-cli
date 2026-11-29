import React from 'react';
import { Box, Text } from 'ink';
import type { Track } from '../../types.js';
import { formatCount, formatDuration, truncate } from '../../util/format.js';

export function ResultsList({
  results,
  selectedIndex,
  start,
  width,
}: {
  results: readonly Track[];
  selectedIndex: number;
  start: number;
  width: number;
}) {
  return (
    <Box flexDirection="column">
      {results.map((track, offset) => {
        const index = start + offset;
        const selected = index === selectedIndex;
        const meta = [
          track.uploader ?? track.channel,
          formatDuration(track.duration),
          track.viewCount !== null ? `${formatCount(track.viewCount)} views` : null,
        ]
          .filter((part): part is string => Boolean(part))
          .join(' · ');
        const title = truncate(`${index + 1}. ${track.title}`, Math.max(12, width - 32));
        const line = `${selected ? '›' : ' '} ${title}  ${truncate(meta, 28)}`;
        return (
          <Text key={track.id} color={selected ? 'cyan' : undefined} inverse={selected} wrap="truncate">
            {line}
          </Text>
        );
      })}
    </Box>
  );
}
