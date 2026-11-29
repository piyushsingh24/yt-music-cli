import { chmodSync } from 'node:fs';

const entry = new URL('../dist/index.js', import.meta.url);
chmodSync(entry, 0o755);
process.stdout.write('Set executable bit on dist/index.js\n');
