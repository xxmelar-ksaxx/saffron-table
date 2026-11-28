import {spawn} from 'node:child_process';
const options = {stdio: 'inherit'};
const children = [
  spawn(process.execPath, ['--watch', 'server/index.mjs'], options),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], options),
];
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of children) child.on('exit', (code) => close(code || 0));
process.on('SIGTERM', () => close());
process.on('SIGINT', () => close());
