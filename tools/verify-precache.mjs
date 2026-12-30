#!/usr/bin/env node
// Checks that the PRECACHE list in sw.js matches the app's files:
//  - everything listed exists (otherwise the service worker would fail to install)
//  - every file in css/, js/ and icons/ is listed (otherwise it wouldn't work offline)
//   node tools/verify-precache.mjs
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const block = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
if (!block) {
  console.error('✗ Could not find "const PRECACHE = [...]" in sw.js');
  process.exit(1);
}
const listed = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const errors = [];

for (const entry of listed) {
  const path = entry === './' ? 'index.html' : entry;
  if (!existsSync(join(root, path))) errors.push(`Listed in PRECACHE but missing: ${entry}`);
}

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [relative(root, full).split(sep).join('/')];
});
const required = ['index.html', 'art.html', 'manifest.webmanifest', ...['css', 'js', 'icons'].flatMap((d) => walk(join(root, d)))];
for (const file of required) {
  if (!listed.includes(file)) errors.push(`Missing from PRECACHE: ${file}`);
}

if (errors.length) {
  errors.forEach((e) => console.error(`✗ ${e}`));
  process.exit(1);
}
console.log(`✓ PRECACHE is complete (${listed.length} entries)`);
