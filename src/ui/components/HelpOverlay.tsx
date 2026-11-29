import React from 'react';
import { Box, Text } from 'ink';

const BINDINGS: Array<[string, string]> = [
  ['Enter', 'search / play selected'],
  ['/', 'edit search query'],
  ['Tab / m', 'toggle YouTube vs YT Music'],
  ['s', 'cycle sort (relevance, views, date, duration, title)'],
  ['a / A', 'queue selected / queue all results'],
  ['Space', 'pause or resume'],
  ['n / p', 'next / previous track'],
  ['Left / Right', 'seek -10s / +10s'],
  ['+ / -', 'volume up / down'],
  ['[ / ]', 'move queue cursor'],
  ['o / d / D', 'play / remove / clear queue'],
  ['x', 'stop playback'],
  ['v', 'toggle yt-dlp/mpv logs'],
  ['r', 'retry initialization after an error'],
  ['?', 'toggle this help'],
  ['q / Ctrl+C', 'quit and clean up mpv'],
];

export function HelpOverlay() {
  return (
    <Box marginTop={1} flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold color="cyan">
        Keys
      </Text>
      {BINDINGS.map(([key, description]) => (
        <Text key={key}>
          <Text color="cyan">{key.padEnd(14)}</Text>
          <Text>{description}</Text>
        </Text>
      ))}
    </Box>
  );
}
