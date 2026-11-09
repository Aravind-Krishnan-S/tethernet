#!/usr/bin/env node
// `npx tethernet` entry point: starts the hub. Data lives in ~/.tethernet unless TETHER_DATA says otherwise,
// so it survives npx cache clean-ups.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Tethernet needs Node 22.13 or newer (this is ${process.versions.node}). Get it from https://nodejs.org`);
  process.exit(1);
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, TETHER_DATA: process.env.TETHER_DATA || path.join(os.homedir(), '.tethernet') };
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'server', 'index.js')], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
