import React from 'react';
import { Box, Text } from 'ink';
import type { SourceKind } from '../../types.js';
import { sourceLabel } from '../labels.js';

export function SearchBar({
  active,
  query,
  cursor,
  source,
  searching,
}: {
  active: boolean;
  query: string;
  cursor: number;
  source: SourceKind;
  searching: boolean;
}) {
  const before = query.slice(0, cursor);
  const at = query[cursor] ?? ' ';
  const after = query.slice(cursor + 1);

  return (
    <Box marginTop={1}>
      <Text color={active ? 'cyan' : 'gray'}>{active ? 'Search ' : 'Query  '}</Text>
      <Text color={active ? 'cyan' : undefined}>[{sourceLabel(source)}] </Text>
      {active ? (
        <Text>
          {before}
          <Text inverse>{at}</Text>
          {after}
          {query.length === 0 ? <Text dimColor> Type a song, artist, or URL...</Text> : null}
        </Text>
      ) : (
        <Text wrap="truncate">{query || '(none)'}</Text>
      )}
      {searching ? <Text color="yellow">  searching...</Text> : null}
    </Box>
  );
}
