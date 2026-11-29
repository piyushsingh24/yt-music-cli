import React from 'react';
import { Box, Text } from 'ink';
import { truncate } from '../../util/format.js';

export function LogPanel({ lines, width }: { lines: readonly string[]; width: number }) {
  return (
    <Box marginTop={1} flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1}>
      <Text bold dimColor>
        Logs (last {lines.length})
      </Text>
      {lines.length === 0 ? (
        <Text dimColor>No logs yet.</Text>
      ) : (
        lines.map((line, index) => (
          <Text key={`${index}-${line.slice(0, 12)}`} dimColor wrap="truncate">
            {truncate(line, Math.max(10, width - 4))}
          </Text>
        ))
      )}
    </Box>
  );
}
