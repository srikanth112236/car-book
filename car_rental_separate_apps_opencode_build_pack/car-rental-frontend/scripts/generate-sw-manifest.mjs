import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const dist = join(process.cwd(), 'dist');
if (!existsSync(dist)) {
  console.error('dist not found; run vite build first');
  process.exit(1);
}

// Precache only the app shell (entry JS + its static imports + CSS). Page
// chunks are lazy-loaded and the service worker runtime-caches them on first
// visit, so precaching every chunk would download the whole app up front and
// defeat route-level code splitting.
const required = [
  'index.html',
  'offline.html',
  'favicon.svg',
  'manifest.webmanifest',
  'manifest-customer.webmanifest',
  'manifest-rider.webmanifest',
];
const files = [];
for (const name of required) {
  if (existsSync(join(dist, name))) files.push(`/${name}`);
}
for (const icon of ['icon-192.png', 'icon-512.png']) {
  if (existsSync(join(dist, 'icons', icon))) files.push(`/icons/${icon}`);
}

const manifestPath = join(dist, '.vite', 'manifest.json');
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const seen = new Set();
  const add = (key) => {
    const entry = manifest[key];
    if (!entry || seen.has(key)) return;
    seen.add(key);
    if (entry.file) files.push(`/${entry.file}`);
    for (const css of entry.css ?? []) files.push(`/${css}`);
    for (const imported of entry.imports ?? []) add(imported);
  };
  const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry);
  if (entryKey) add(entryKey);
}

// Fallback for older builds without a manifest: keep the previous behaviour.
if (!files.some((file) => /^\/assets\/index-.*\.js$/.test(file))) {
  const walkAssets = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walkAssets(full);
      else files.push(`/${relative(dist, full).replaceAll('\\', '/')}`);
    }
  };
  if (existsSync(join(dist, 'assets'))) walkAssets(join(dist, 'assets'));
}

const unique = [...new Set(files)].sort();
writeFileSync(join(dist, 'sw-assets.json'), JSON.stringify(unique));
console.log(`Wrote dist/sw-assets.json with ${unique.length} shell assets`);

// Keep the service worker itself fresh without hashing the filename and give
// every build its own cache version so the activate handler purges old hashed
// chunks instead of letting them accumulate in one cache forever.
const swPath = join(dist, 'sw.js');
if (existsSync(swPath)) {
  const stamp = new Date().toISOString();
  const version = stamp.replace(/[^0-9]/g, '').slice(0, 17);
  const source = readFileSync(swPath, 'utf8').replace(
    /const CACHE = '[^']*';/,
    `const CACHE = 'wh-shell-${version}';`,
  );
  writeFileSync(swPath, `/* built ${stamp} */\n${source}`);
  console.log(`Versioned service worker cache: wh-shell-${version}`);
}
