// Builds dist/tethernet-<version>.zip (no node_modules: start.bat installs them on first run).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const items = ['bin', 'server', 'public', 'worker', 'scripts', 'docs', 'package.json', 'package-lock.json', 'start.bat', 'autostart.bat', 'README.md', 'LICENSE', 'NOTICE', 'SECURITY.md', 'CHANGELOG.md'];
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const out = path.join('dist', `tethernet-${version}.zip`);
fs.rmSync(path.join(root, out), { force: true });
execFileSync('tar', ['-a', '-c', '-f', out, ...items], { cwd: root, stdio: 'inherit' }); // Windows 10+ ships bsdtar, which writes zip
console.log(`Wrote ${out}`);
