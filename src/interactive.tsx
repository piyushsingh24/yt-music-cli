import React from 'react';
import { render } from 'ink';
import { App } from './ui/App.js';
import { AppController } from './app/AppController.js';
import type { AppConfig } from './types.js';

export async function runInteractive(config: AppConfig): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      'Interactive mode requires a TTY. Use "ytplay search <query>" or "ytplay play <target>".\n',
    );
    return 1;
  }

  const controller = new AppController(config);
  const instance = render(<App controller={controller} />, { exitOnCtrlC: false });

  const onSignal = (): void => {
    void controller.quit();
    instance.unmount();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    await instance.waitUntilExit();
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    controller.killSync();
  }
  return 0;
}
