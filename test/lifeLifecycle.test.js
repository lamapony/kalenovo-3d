import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three/webgpu';
import { alignStreet, alignWayEnd } from '../src/village/street.js';
import { createLife } from '../src/life/index.js';
import { releaseOnUnload } from '../src/life/lifecycle.js';

const read = f => JSON.parse(fs.readFileSync(new URL(`../public/data/${f}`, import.meta.url)));
const doc = JSON.parse(fs.readFileSync(new URL('../data/main-street-houses.json', import.meta.url)));
const meta = read('meta.json');
let features = read('osm.geojson').features;
features = alignStreet(features, meta, doc.centreline);
features = alignWayEnd(features, meta, doc.junctionMouth);
const osm = { features };
const spawn = meta.defaultSpawn;
const params = { life: 1, player: 'dog', lifeDensity: 1, lifeSeed: 1, lifeFreeze: null, sound: 0 };

// A window stand-in that counts its pagehide listeners.
class FakeWindow extends EventTarget {
  listeners = 0;
  addEventListener(type, fn, opts) { if (type === 'pagehide') this.listeners++; super.addEventListener(type, fn, opts); }
  removeEventListener(type, fn, opts) { if (type === 'pagehide') this.listeners--; super.removeEventListener(type, fn, opts); }
}
const pagehide = persisted => Object.defineProperty(new Event('pagehide'), 'persisted', { value: persisted });

function setup(p = params) {
  const scene = new THREE.Scene();
  const life = createLife({ params: p, meta, osm, ground: () => 0, loadDogModel: () => null });
  scene.add(life.group);
  // Counts the disposals the helper triggers.
  let disposals = 0;
  const watched = Object.create(life);
  watched.dispose = () => { disposals++; life.dispose(); };
  const win = new FakeWindow();
  const release = releaseOnUnload(watched, win);
  return { scene, life, win, release, disposals: () => disposals };
}

function camera() {
  const c = new THREE.PerspectiveCamera(64, 16 / 9, .2, 16000);
  c.position.set(spawn.x, 1.6, spawn.z);
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
  return c;
}
const carPositions = life => life.traffic.vehicles.map(v => [v.pilot.state.x, v.pilot.state.z]);

test('pagehide into the back/forward cache keeps the live layer drawn and moving', () => {
  const { scene, life, win, disposals } = setup();
  const cam = camera();
  const before = life.stats();
  win.dispatchEvent(pagehide(true));
  assert.equal(disposals(), 0);
  // Back from the cache: the cars and the dog are still in the scene and the cars still drive.
  assert.deepEqual(life.stats(), before);
  assert.ok(scene.children.includes(life.group));
  assert.equal(life.group.children.filter(o => o.isInstancedMesh).length, before.meshes);
  const start = carPositions(life);
  for (let i = 0; i < 120; i++) life.update(1 / 60, cam);
  assert.ok(carPositions(life).some(([x, z], i) => Math.hypot(x - start[i][0], z - start[i][1]) > .5), 'cars moved after pageshow');
  assert.equal(win.listeners, 1, 'still listening for the real unload');
});

test('pagehide on a real unload disposes once and stops listening; repeats are safe', () => {
  const { scene, life, win, release, disposals } = setup();
  win.dispatchEvent(pagehide(false));
  assert.equal(disposals(), 1);
  assert.equal(win.listeners, 0, 'listener removed');
  assert.deepEqual(life.stats(), { enabled: true, meshes: 0, actors: 0 });
  assert.equal(scene.children.includes(life.group), false);
  win.dispatchEvent(pagehide(false));
  win.dispatchEvent(pagehide(true));
  release();
  assert.equal(disposals(), 1);
  assert.doesNotThrow(() => life.update(1 / 60, camera()));
});

test('release (device lost, start error) disposes once and removes the pagehide listener', () => {
  const { life, win, release, disposals } = setup();
  release();
  assert.equal(disposals(), 1);
  assert.equal(win.listeners, 0);
  assert.equal(life.stats().actors, 0);
  release();
  win.dispatchEvent(pagehide(false));
  assert.equal(disposals(), 1);
});

test('a disabled live layer registers no pagehide listener; release stays safe', () => {
  const { win, release, disposals } = setup({ life: 0 });
  assert.equal(win.listeners, 0);
  win.dispatchEvent(pagehide(false));
  assert.equal(disposals(), 0);
  release();
  release();
  assert.equal(disposals(), 1);
  assert.doesNotThrow(() => releaseOnUnload(null, new FakeWindow())());
});

test('others (the parked vehicles) are released with life, once, also without a live layer', () => {
  let n = 0;
  const other = { dispose: () => n++ };
  const win = new FakeWindow();
  const life = createLife({ params, meta, osm, ground: () => 0, loadDogModel: () => null });
  const release = releaseOnUnload(life, win, [other]);
  win.dispatchEvent(pagehide(false));
  release();
  assert.equal(n, 1);
  let m = 0;
  const alone = releaseOnUnload(null, win, [{ dispose: () => m++ }]);
  alone(); alone();
  assert.equal(m, 1);
});
