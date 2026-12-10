// CC0 PBR texture sets from public/textures/<name>/{color,normal,rough}.webp (see CREDITS.md).
// The files are prefetched by entry.js (prefetch.js fetchTexture); the bytes are decoded through
// an object URL by the same ImageLoader TextureLoader uses, so the textures are the same
// HTMLImageElement uploads as before, downloaded once. A failed prefetch loads the file URL.
import * as THREE from 'three/webgpu';
import { fetchTexture } from './prefetch.js';
import { villageTexturePath } from './textureFiles.js';

const imageLoader = new THREE.ImageLoader();
imageLoader.setCrossOrigin('anonymous'); // as TextureLoader
const cache = new Map();
const base = import.meta.env?.BASE_URL ?? '/';

function loadImage(url) {
  return new Promise((resolve, reject) => imageLoader.load(url, resolve, undefined, reject));
}

// Image for a path below the base URL: the prefetched bytes, else the file itself.
async function prefetchedImage(path) {
  let blob;
  try { blob = await fetchTexture(path); } catch { return loadImage(`${base}${path}`); }
  const url = URL.createObjectURL(blob);
  try { return await loadImage(url); } finally { URL.revokeObjectURL(url); }
}

// A texture filled when its image arrives (as TextureLoader.load); ready resolves with it.
export function prefetchedTexture(path, srgb, anisotropy = 8) {
  const texture = new THREE.Texture();
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const ready = prefetchedImage(path).then(image => { texture.image = image; texture.needsUpdate = true; return texture; });
  return { texture, ready };
}

function load(path, srgb) {
  const { texture, ready } = prefetchedTexture(path, srgb);
  ready.catch(() => {}); // as TextureLoader.load without onError: the texture stays empty
  return texture;
}

export function textureSet(name) {
  if (!cache.has(name)) {
    cache.set(name, {
      color: load(villageTexturePath(name, 'color'), true),
      normal: load(villageTexturePath(name, 'normal'), false),
      rough: load(villageTexturePath(name, 'rough'), false),
    });
  }
  return cache.get(name);
}
