import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOWNLOAD_SHARE, createLoadProgress } from '../src/loadProgress.js';
import { DATA_FILES, DOG_MODEL_FILE, DOG_MODEL_TASK, fetchDogModelBuffer, registerLoadTasks, settleDogModelTask } from '../src/prefetch.js';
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
  // Waits for life.ready only when the dog is on the bar (dogOnBar = dogModelPreload).
  assert.match(main, /const dogOnBar = dogModelPreload\(params\);/);
  assert.doesNotMatch(main, /^\s*await life\.ready;/m);
  const settle = main.indexOf('await settleDogModelTask(loadProgress, { onBar: dogOnBar, ready: life.ready });');
  const compile = main.indexOf("loadProgress.stage('compile')"), end = main.indexOf("loadProgress.stage('done')");
  assert.ok(settle > 0 && settle < compile && compile < end, `${settle} ${compile} ${end}`);
  assert.ok(end < main.indexOf('renderer.setAnimationLoop(frame)'));
});

test('dog preload: the first frame waits for the dog model only when the dog plays', async () => {
  const never = new Promise(() => {}); // a model that never arrives
  const cases = [['?view=street&player=dog', false], ['?view=bird&player=dog', false], ['?player=walker', false],
    ['?dogModel=procedural', false], ['', true], ['?cam=1,2,90&player=dog', true]];
  for (const [query, onBar] of cases) {
    const params = parseParams(query);
    assert.equal(dogModelPreload(params), onBar, query);
    const progress = createLoadProgress();
    registerLoadTasks(progress, { dogModel: onBar });
    for (const key of [...DATA_FILES.map(([file]) => `data:${file}`), 'app', 'textures', 'hdri']) progress.done(key);
    let release;
    const ready = onBar ? new Promise(resolve => { release = resolve; }) : never;
    let settled = false;
    const settling = settleDogModelTask(progress, { onBar, ready }).then(() => { settled = true; });
    await new Promise(resolve => setTimeout(resolve, 5));
    // Hidden idle dog, walker, procedural: no wait at all, even for a model that never loads.
    assert.equal(settled, !onBar, query);
    if (onBar) {
      assert.ok(progress.snapshot().loaded < progress.snapshot().total, query); // the dog task holds the bar
      release(); await settling; assert.equal(settled, true, query);
    }
    // Every task is complete in all cases: the dog task closed after the wait, or never registered.
    assert.equal(progress.snapshot().loaded, progress.snapshot().total, query);
    progress.stage('compile'); progress.stage('done');
    assert.equal(progress.snapshot().fraction, 1, query);
  }
});
