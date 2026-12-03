import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const forbidden = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /(?:ghp_|github_pat_|sk-[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16})/,
  /193\.32\.204\.199/,
  /#ghc2|auto_20261015|p16n/,
];
const ignored = new Set(['.git', 'node_modules', 'vendor']);
const roots = ['public', 'src', 'bin', 'data', 'database', 'docs', 'tests', 'scripts', '.github'];
const textExtensions = new Set(['.css', '.html', '.js', '.json', '.md', '.mjs', '.php', '.sql', '.yml', '.yaml', '.txt']);

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (ignored.has(entry.name)) continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

const files = [];
for (const root of roots) {
  try { files.push(...await walk(root)); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const violations = [];
// The scanner defines the forbidden patterns, so it cannot contain them literally.
const selfPath = 'scripts/check-repo.mjs';
for (const file of files) {
  if (file === selfPath) continue;
  const dot = file.lastIndexOf('.');
  if (dot < 0 || !textExtensions.has(file.slice(dot))) continue;
  const content = await readFile(file, 'utf8');
  for (const pattern of forbidden) {
    if (pattern.test(content)) violations.push(`${file}: ${pattern}`);
  }
}
if (violations.length) {
  console.error(violations.join('\n'));
  process.exit(1);
}
// Parse every shell helper so a syntax error fails here, not at first use.
const scripts = await readdir('scripts');
const broken = [];
for (const name of scripts.filter(entry => entry.endsWith('.sh'))) {
  const result = spawnSync('bash', ['-n', join('scripts', name)], { encoding: 'utf8' });
  if (result.status !== 0) broken.push(`${name}: ${(result.stderr || '').trim()}`);
}
if (broken.length) {
  console.error(broken.join('\n'));
  process.exit(1);
}

console.log(`Repository check passed for ${files.length} files.`);
