#!/usr/bin/env node
// Comprueba que la lista PRECACHE de sw.js coincide con los archivos de la app:
//  - todo lo listado existe (si no, el service worker no llegaría a instalarse)
//  - todo archivo de css/, js/ e icons/ está listado (si no, no funcionaría offline)
//   node tools/verify-precache.mjs
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const block = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
if (!block) {
  console.error('✗ No se encontró "const PRECACHE = [...]" en sw.js');
  process.exit(1);
}
const listed = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const errors = [];

for (const entry of listed) {
  const path = entry === './' ? 'index.html' : entry;
  if (!existsSync(join(root, path))) errors.push(`Listado en PRECACHE pero no existe: ${entry}`);
}

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [relative(root, full).split(sep).join('/')];
});
const required = ['index.html', 'manifest.webmanifest', ...['css', 'js', 'icons'].flatMap((d) => walk(join(root, d)))];
for (const file of required) {
  if (!listed.includes(file)) errors.push(`Falta en PRECACHE: ${file}`);
}

if (errors.length) {
  errors.forEach((e) => console.error(`✗ ${e}`));
  process.exit(1);
}
console.log(`✓ PRECACHE correcto (${listed.length} entradas)`);
