import React from 'react';
import { Box, Text } from 'ink';
import type { AppSnapshot } from '../../app/AppController.js';
import type { SortKey, SourceKind } from '../../types.js';
import { truncate } from '../../util/format.js';
import { sourceLabel } from '../labels.js';

export function Header({
  snapshot,
  source,
  sort,
  width,
}: {
  snapshot: AppSnapshot;
  source: SourceKind;
  sort: SortKey;
  width: number;
}) {
  const binaries = snapshot.binaries;
  const versions = binaries
    ? `mpv ${binaries.mpv.version.replace(/^mpv\s+/i, '')} · yt-dlp ${binaries.ytDlp.version} · ${binaries.jsRuntime.kind} ${binaries.jsRuntime.version.replace(/^v/, '')}`
    : '';

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between">
        <Text bold color="cyan">
          yt-music-cli
        </Text>
        <Text dimColor>
          {sourceLabel(source)} · sort:{sort} · {snapshot.phase}
        </Text>
      </Box>
      {versions ? (
        <Text dimColor wrap="truncate">
          {truncate(versions, Math.max(10, width - 2))}
        </Text>
      ) : null}
    </Box>
  );
}
