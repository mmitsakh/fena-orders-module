// Runs every dev process in one terminal and stops them all cleanly on Ctrl+C.
// pnpm --parallel reports SIGINT as a failure, so the root `pnpm dev` uses this instead.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bin = (dir, name) => join(root, dir, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
const tscWatch = (dir, project) => [bin(dir, 'tsc'), ['-p', project, '--watch', '--preserveWatchOutput']];
const nodeWatch = ['--env-file-if-exists=../../.env', '--enable-source-maps', '--watch', 'dist/main.js'];

const tasks = [
  { name: 'shared', dir: 'packages/shared', cmd: tscWatch('packages/shared', 'tsconfig.build.json') },
  { name: 'api:tsc', dir: 'apps/api', cmd: tscWatch('apps/api', 'tsconfig.build.json') },
  { name: 'api', dir: 'apps/api', cmd: [process.execPath, nodeWatch] },
  { name: 'worker:tsc', dir: 'apps/worker', cmd: tscWatch('apps/worker', 'tsconfig.json') },
  { name: 'worker', dir: 'apps/worker', cmd: [process.execPath, nodeWatch] },
  { name: 'web', dir: 'apps/web', cmd: [bin('apps/web', 'vite'), []] },
];

const width = Math.max(...tasks.map((t) => t.name.length));
const children = new Set();
let stopping = false;
let exitCode = 0;

function prefix(name, stream, target) {
  let rest = '';
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) target.write(`[${name.padEnd(width)}] ${line}\n`);
  });
  stream.on('end', () => rest && target.write(`[${name.padEnd(width)}] ${rest}\n`));
}

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}

for (const task of tasks) {
  const [command, args] = task.cmd;
  const child = spawn(command, args, {
    cwd: join(root, task.dir),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' },
    shell: process.platform === 'win32',
  });
  children.add(child);
  prefix(task.name, child.stdout, process.stdout);
  prefix(task.name, child.stderr, process.stderr);
  child.on('error', (err) => {
    console.error(`[${task.name}] failed to start: ${err.message}`);
    stopAll(1);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[${task.name}] exited (${signal ?? code}), stopping the others`);
      stopAll(code || 1);
    }
    if (children.size === 0) process.exit(exitCode);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll(0));
