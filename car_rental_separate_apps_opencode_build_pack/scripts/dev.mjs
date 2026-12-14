#!/usr/bin/env node
/**
 * One command for local development.
 *
 * Usage:
 *   node scripts/dev.mjs
 *
 * Starts Nest in watch mode and Vite together. Ctrl+C stops both.
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children = [];

function run(name, cwd, args) {
  const child = spawn(npm, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FORCE_COLOR: '1' },
    shell: process.platform === 'win32',
  });
  const prefix = `[${name}] `;
  const write = (stream, chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line) stream.write(prefix + line + '\n');
    }
  };
  child.stdout.on('data', (chunk) => write(process.stdout, chunk));
  child.stderr.on('data', (chunk) => write(process.stderr, chunk));
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`${prefix}exited with code ${code}`);
      process.exitCode = code;
    }
  });
  children.push(child);
  return child;
}

const backend = join(root, 'car-rental-backend');
const frontend = join(root, 'car-rental-frontend');

console.log('Starting backend watch and frontend dev server…');
run('api', backend, ['run', 'start:dev']);
run('web', frontend, ['run', 'dev']);

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
