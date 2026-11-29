import React, { useEffect, useState } from 'react';
import { Text } from 'ink';

const FRAMES = ['|', '/', '-', '\\'];

export function Spinner({ label, color = 'cyan' }: { label: string; color?: string }) {
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setFrame((current) => (current + 1) % FRAMES.length);
    }, 120);
    timer.unref?.();
    return () => {
      clearInterval(timer);
    };
  }, []);

  return (
    <Text color={color}>
      {FRAMES[frame] ?? '|'} {label}
    </Text>
  );
}
