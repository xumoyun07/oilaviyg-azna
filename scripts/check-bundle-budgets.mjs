import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dist = path.resolve(process.cwd(), 'dist');
const manifestPath = path.join(dist, '.vite', 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error('Missing dist/.vite/manifest.json. Run vite build first.');
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const budget = {
  maxChunkRawBytes: 500 * 1024,
  maxInitialJsGzipBytes: 170 * 1024,
  maxFontModuleRawBytes: 500 * 1024,
  maxPrecacheBytes: 2.8 * 1024 * 1024,
};
const fileSize = (rel) => {
  const abs = path.join(dist, rel);
  return fs.existsSync(abs) ? fs.statSync(abs).size : 0;
};
const gzipSize = (rel) => {
  const abs = path.join(dist, rel);
  if (!fs.existsSync(abs)) return 0;
  return zlib.gzipSync(fs.readFileSync(abs)).length;
};
const entry = Object.values(manifest).find((item) => item && item.isEntry);
if (!entry) {
  console.error('Entry chunk not found in Vite manifest.');
  process.exit(1);
}
const initialFiles = new Set();
const visit = (key, seen = new Set()) => {
  if (seen.has(key)) return;
  seen.add(key);
  const item = manifest[key];
  if (!item) return;
  if (item.file) initialFiles.add(item.file);
  for (const imported of item.imports ?? []) visit(imported, seen);
};
visit(entry.src ?? Object.keys(manifest).find((key) => manifest[key]?.isEntry));
const initialJs = [...initialFiles].filter((file) => file.endsWith('.js'));
const initialJsGzip = initialJs.reduce((sum, file) => sum + gzipSize(file), 0);

const assetsDir = path.join(dist, 'assets');
const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
const oversizedChunks = [];
let fontModuleRaw = 0;
for (const name of assetFiles) {
  if (!name.endsWith('.js')) continue;
  const raw = fileSize(path.join('assets', name));
  if (raw > budget.maxChunkRawBytes) oversizedChunks.push({ name, raw });
  if (name.startsWith('unicode-font-base64-')) fontModuleRaw = raw;
}

const precacheExtensions = new Set(['.js', '.css', '.html', '.woff2', '.svg', '.png']);
const walk = (dir) => {
  let total = 0;
  for (const entryName of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entryName.name);
    if (entryName.isDirectory()) {
      if (entryName.name === '.vite') continue;
      total += walk(abs);
      continue;
    }
    if (entryName.name === 'sw.js' || entryName.name === 'sw.mjs') continue;
    if (precacheExtensions.has(path.extname(entryName.name))) {
      total += fs.statSync(abs).size;
    }
  }
  return total;
};
const precacheBytes = walk(dist);

const failures = [];
if (oversizedChunks.length > 0) {
  failures.push('JS chunks over 500 KB raw: ' + oversizedChunks.map((c) => `${c.name} (${Math.round(c.raw / 1024)} KB)`).join(', '));
}
if (initialJsGzip > budget.maxInitialJsGzipBytes) {
  failures.push(`Initial JS gzip ${Math.round(initialJsGzip / 1024)} KB exceeds ${Math.round(budget.maxInitialJsGzipBytes / 1024)} KB`);
}
if (fontModuleRaw > budget.maxFontModuleRawBytes) {
  failures.push(`PDF font module ${Math.round(fontModuleRaw / 1024)} KB exceeds ${Math.round(budget.maxFontModuleRawBytes / 1024)} KB`);
}
if (precacheBytes > budget.maxPrecacheBytes) {
  failures.push(`Precache estimate ${(precacheBytes / (1024 * 1024)).toFixed(2)} MiB exceeds ${(budget.maxPrecacheBytes / (1024 * 1024)).toFixed(2)} MiB`);
}

console.log(`Bundle budget report:`);
console.log(`  initial JS gzip: ${(initialJsGzip / 1024).toFixed(1)} KB`);
console.log(`  PDF font module: ${(fontModuleRaw / 1024).toFixed(1)} KB`);
console.log(`  precache estimate: ${(precacheBytes / (1024 * 1024)).toFixed(2)} MiB`);
console.log(`  chunks over 500 KB raw: ${oversizedChunks.length}`);
if (failures.length > 0) {
  for (const failure of failures) console.error('BUDGET FAIL: ' + failure);
  process.exit(1);
}
console.log('All bundle budgets passed.');
