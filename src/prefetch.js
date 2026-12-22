// Data downloads, started by the small entry chunk (src/entry.js) before the app chunks
// (three.js, terrain, village) are fetched and parsed; main.js picks up the same promises.
// Bytes read are reported to the loading bar (loadProgress.js).
import { loadProgress } from './loadProgress.js';
import { TEXTURE_BYTES } from './textureFiles.js';

const pending = new Map();

// Reads the body in chunks so the loading bar moves; total from Content-Length when it is the
// plain body size (a compressed transfer reports the encoded size, so it is ignored then).
async function readBody(response, key, progress = loadProgress) {
  const encoded = response.headers.get('content-encoding');
  const total = encoded && encoded !== 'identity' ? 0 : Number(response.headers.get('content-length')) || 0;
  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer();
    progress?.bytes(key, buffer.byteLength, total);
    return buffer;
  }
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); length += value.byteLength;
    progress?.bytes(key, length, total);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}

// Vite replaces import.meta.env.BASE_URL; under node (tests) there is no import.meta.env.
const base = () => (import.meta.env ? import.meta.env.BASE_URL : '/');

export function fetchData(file, type = 'json') {
  const key = `${type}:${file}`;
  if (!pending.has(key)) {
    const progressKey = `data:${file}`;
    const request = fetch(`${base()}data/${file}`).then(async response => {
      if (!response.ok) throw new Error(`Could not load ${file} (${response.status}).`);
      const buffer = await readBody(response, progressKey);
      loadProgress.done(progressKey);
      return type === 'binary' ? buffer : JSON.parse(new TextDecoder().decode(buffer));
    });
    request.catch(() => {}); // reported where main.js awaits it
    pending.set(key, request);
  }
  return pending.get(key);
}

// The player dog's Blender model (public/models/player-dog.glb, about 59 KB): fetched once
// (entry.js starts it with the data files when the dog plays, params.js dogModelPreload; main.js
// hands the same promise to createLife). Its bytes fill the DOG_MODEL_TASK bar task, which
// main.js closes only once the model is drawn or the procedural fallback is (the bar stays
// short of 100 % until then). progress null: not on the bar (the hidden idle dog of a ?view= preset).
// Resolves to the raw ArrayBuffer; fetchImpl is injectable for tests.
export const DOG_MODEL_FILE = 'models/player-dog.glb', DOG_MODEL_TASK = 'model:dog', DOG_MODEL_BYTES = 59e3;
export function fetchDogModelBuffer({ progress = loadProgress, fetchImpl = globalThis.fetch } = {}) {
  if (!pending.has(DOG_MODEL_TASK)) {
    const request = Promise.resolve().then(() => fetchImpl(`${base()}${DOG_MODEL_FILE}`)).then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return readBody(response, DOG_MODEL_TASK, progress);
    });
    request.catch(() => {}); // reported where createLife awaits it (procedural fallback)
    pending.set(DOG_MODEL_TASK, request);
  }
  return pending.get(DOG_MODEL_TASK);
}

// Texture maps (textureFiles.js), started by entry.js after the data and the app chunks so their
// download overlaps the app parse and the scene build (before: requested only after the build).
// Low fetch priority, so the data and code requests go first. Resolves to a Blob; textures.js
// decodes it through an object URL exactly as TextureLoader decodes the file URL, so each file
// downloads once whatever the cache headers. Bytes read go to the TEXTURES_TASK bar task.
export const TEXTURES_TASK = 'textures';
const textureBytes = new WeakMap(); // progress -> bytes read over all texture files
export function fetchTexture(path, { progress = loadProgress, fetchImpl = globalThis.fetch } = {}) {
  const key = `texture:${path}`;
  if (!pending.has(key)) {
    let counted = 0;
    const counter = progress && { bytes(_, loaded) {
      const sum = (textureBytes.get(progress) ?? 0) + loaded - counted;
      counted = loaded; textureBytes.set(progress, sum); progress.bytes(TEXTURES_TASK, sum);
    } };
    const request = Promise.resolve().then(() => fetchImpl(`${base()}${path}`, { priority: 'low' })).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const type = response.headers.get('content-type') || 'image/webp';
      return new Blob([await readBody(response, key, counter)], { type });
    });
    request.catch(() => {}); // textures.js falls back to the file URL
    pending.set(key, request);
  }
  return pending.get(key);
}

// Starts every texture download for the season, in order (ground maps first, they are awaited
// before the build); closes the bar task when all are read.
export function prefetchTextures(files, { progress = loadProgress, fetchImpl } = {}) {
  const all = files.map(path => fetchTexture(path, { progress, fetchImpl }));
  Promise.allSettled(all).then(() => progress?.done(TEXTURES_TASK));
  return all;
}

// main.js before the first frame: when the dog's model is a bar task (onBar, params.js
// dogModelPreload) wait for the final dog (ready: life.ready, never rejects, at most 10 s), then
// close the task. Otherwise (walker, hidden idle dog, procedural dog) there is no task and
// nothing to wait for: the idle dog's model keeps loading off the bar after the first frame.
export async function settleDogModelTask(progress, { onBar = false, ready = Promise.resolve() } = {}) {
  if (!onBar) return;
  await ready;
  progress.done(DOG_MODEL_TASK);
}

// [file, type, approximate bytes (only the weight of each file on the loading bar)]
export const DATA_FILES = [
  ['meta.json', 'json', 600], ['dem-info.json', 'json', 800],
  ['heightmap-513.u16', 'binary', 526e3], ['heightmap-far-7500m-257.f32', 'binary', 264e3],
  ['osm.geojson', 'json', 51e3], ['buildings-gba.geojson', 'json', 140e3],
  ['forest-map.bin', 'binary', 50e3],
];

// Other downloads before the first frame, approximate bytes as loading bar weights: the app
// code (three.js and the village chunks), the ground and village textures (summer adds three
// ground sets) and the sky HDRI, and the player dog's model when it is preloaded (dogModel).
// Registered up front so the bar does not run ahead of tasks that start later.
export function registerLoadTasks(progress, { summer = false, dogModel = false } = {}) {
  for (const [file, , bytes] of DATA_FILES) progress.add(`data:${file}`, bytes);
  if (dogModel) progress.add(DOG_MODEL_TASK, DOG_MODEL_BYTES);
  progress.add('app', 1.6e6);
  progress.add(TEXTURES_TASK, summer ? TEXTURE_BYTES.summer : TEXTURE_BYTES.winter);
  progress.add('hdri', 355e3);
}
