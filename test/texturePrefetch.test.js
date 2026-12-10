import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createLoadProgress } from '../src/loadProgress.js';
import { TEXTURES_TASK, fetchTexture, prefetchTextures, registerLoadTasks } from '../src/prefetch.js';
import { TERRAIN_SETS, TEXTURE_BYTES, VILLAGE_MAPS, VILLAGE_SETS, textureFiles } from '../src/textureFiles.js';

const source = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const publicFile = path => new URL(`../public/${path}`, import.meta.url);

test('texture prefetch: every file exists, ground maps first, summer adds the three summer ground sets', () => {
  const winter = textureFiles(), summer = textureFiles({ summer: true });
  assert.equal(winter.length, 6 + VILLAGE_SETS.length * VILLAGE_MAPS.length);
  assert.equal(summer.length, winter.length + 7);
  assert.equal(new Set(summer).size, summer.length);
  for (const path of summer) assert.ok(existsSync(publicFile(path)), path);
  assert.ok(winter.slice(0, 6).every(path => path.startsWith('textures/terrain/')));
  assert.ok(winter.every(path => summer.includes(path)));
  for (const set of Object.values(TERRAIN_SETS).filter(s => s.summerOnly)) assert.ok(!winter.some(path => path.includes(set.file)));
});

test('texture prefetch: bar weights within 5 % of the real file sizes', () => {
  for (const [season, files] of [['winter', textureFiles()], ['summer', textureFiles({ summer: true })]]) {
    const bytes = files.reduce((sum, path) => sum + statSync(publicFile(path)).size, 0);
    assert.ok(Math.abs(bytes / TEXTURE_BYTES[season] - 1) < .05, `${season}: ${bytes}`);
  }
  const progress = createLoadProgress();
  registerLoadTasks(progress, { summer: true });
  const winter = createLoadProgress();
  registerLoadTasks(winter);
  assert.equal(progress.snapshot().total - winter.snapshot().total, TEXTURE_BYTES.summer - TEXTURE_BYTES.winter);
});

test('texture prefetch: one low-priority fetch per file, a typed Blob, bytes summed on the bar, task closed after all', async () => {
  const progress = createLoadProgress().add(TEXTURES_TASK, 3000);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init?.priority]);
    return { ok: true, headers: { get: name => (name === 'content-type' ? 'image/webp' : name === 'content-length' ? '1000' : null) }, arrayBuffer: async () => new ArrayBuffer(1000) };
  };
  const paths = ['textures/test-a.webp', 'textures/test-b.webp'];
  const [a, b] = prefetchTextures(paths, { progress, fetchImpl });
  assert.equal(fetchTexture(paths[0], { progress, fetchImpl }), a); // the loader gets the same download
  const blob = await a; await b;
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'image/webp');
  assert.equal(blob.size, 1000);
  assert.deepEqual(calls, [['/textures/test-a.webp', 'low'], ['/textures/test-b.webp', 'low']]);
  assert.equal(progress.snapshot().loaded, 2000);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(progress.snapshot().loaded, 3000); // done: the task counts as complete
});

test('texture prefetch: a failed download rejects (textures.js then loads the file URL) and still closes the task', async () => {
  const progress = createLoadProgress().add(TEXTURES_TASK, 500);
  const fetchImpl = async () => ({ ok: false, status: 404, headers: { get: () => null } });
  const [request] = prefetchTextures(['textures/test-missing.webp'], { progress, fetchImpl });
  await assert.rejects(request, /404/);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(progress.snapshot().loaded, 500);
  assert.match(source('textures.js'), /catch \{ return loadImage\(`\$\{base\}\$\{path\}`\); \}/);
});

test('texture prefetch: entry.js starts it after the data and the app import; loaders read the prefetched files', () => {
  const entry = source('entry.js');
  const dataAt = entry.indexOf('fetchData(file, type)'), appAt = entry.indexOf("import('./main.js')"), texAt = entry.indexOf('prefetchTextures(textureFiles(');
  assert.ok(dataAt > 0 && appAt > dataAt && texAt > appAt);
  assert.match(source('textures.js'), /fetchTexture\(path\)/);
  assert.match(source('terrainMaterial.js'), /prefetchedTexture\(terrainTexturePath\(file\)/);
  assert.doesNotMatch(source('textures.js') + source('terrainMaterial.js'), /\.jpg/);
});
