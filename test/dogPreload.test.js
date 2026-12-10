import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOWNLOAD_SHARE, createLoadProgress } from '../src/loadProgress.js';
import { DOG_MODEL_FILE, DOG_MODEL_TASK, fetchDogModelBuffer, registerLoadTasks } from '../src/prefetch.js';
import { dogModelPreload, parseParams } from '../src/params.js';

const source = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

test('dog preload: only when the dog plays and ?dogModel=procedural is not given', () => {
  assert.equal(dogModelPreload(parseParams('')), true);
  assert.equal(dogModelPreload(parseParams('?cam=1,2,90&player=dog')), true);
  assert.equal(dogModelPreload(parseParams('?player=walker')), false);
  assert.equal(dogModelPreload(parseParams('?life=0')), false);
  assert.equal(dogModelPreload(parseParams('?view=street&player=dog')), false); // hidden idle dog
  assert.equal(dogModelPreload(parseParams('?dogModel=procedural')), false);
  assert.equal(parseParams('?dogModel=other').dogModel, 'glb');
});

test('dog preload: the model is a loading bar task only when preloaded', () => {
  const withDog = createLoadProgress(), without = createLoadProgress();
  registerLoadTasks(withDog, { dogModel: true });
  registerLoadTasks(without);
  assert.equal(withDog.snapshot().total - without.snapshot().total, 59e3);
});

test('dog preload: one fetch for every caller, bytes on the bar, the task stays open until main.js closes it', async () => {
  const progress = createLoadProgress().add(DOG_MODEL_TASK, 59e3);
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    return { ok: true, headers: { get: name => (name === 'content-length' ? '59240' : null) }, arrayBuffer: async () => new ArrayBuffer(59240) };
  };
  const first = fetchDogModelBuffer({ progress, fetchImpl });
  const second = fetchDogModelBuffer({ progress, fetchImpl }); // createLife's loader after entry.js
  assert.equal(first, second);
  const buffer = await first;
  assert.equal(buffer.byteLength, 59240);
  assert.deepEqual(urls, [`/${DOG_MODEL_FILE}`]);
  // All bytes in, but not done: the bar holds below 100 % (download share), even in compile.
  assert.equal(progress.snapshot().loaded, 59240);
  progress.stage('compile');
  assert.ok(progress.snapshot().fraction <= DOWNLOAD_SHARE);
  progress.done(DOG_MODEL_TASK); progress.stage('done');
  assert.equal(progress.snapshot().fraction, 1);
});

test('dog preload: entry.js starts the download, main.js reuses it and waits for the final dog before the bar ends', () => {
  const entry = source('entry.js'), main = source('main.js');
  assert.match(entry, /registerLoadTasks\(loadProgress, \{[^}]*dogModel \}\)/);
  assert.match(entry, /if \(dogModel\) fetchDogModelBuffer\(\);/);
  // createLife gets the shared download (no second fetch inside the life layer).
  assert.match(main, /fetchDogModelBuffer\(/);
  assert.match(main, /createLife\(\{[^}]*loadDogModel \}\)/);
  const ready = main.indexOf('await life.ready;'), done = main.indexOf('loadProgress.done(DOG_MODEL_TASK)');
  const compile = main.indexOf("loadProgress.stage('compile')"), end = main.indexOf("loadProgress.stage('done')");
  assert.ok(ready > 0 && ready < done && done < compile && compile < end, `${ready} ${done} ${compile} ${end}`);
  assert.ok(end < main.indexOf('renderer.setAnimationLoop(frame)'));
});
