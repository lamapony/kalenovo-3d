import test from 'node:test';
import assert from 'node:assert/strict';
import { DOWNLOAD_SHARE, createLoadProgress, progressLabel } from '../src/loadProgress.js';
import { DATA_FILES, registerLoadTasks } from '../src/prefetch.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

test('load progress: bytes of all tasks fill the download share, compile and done finish it', () => {
  const p = createLoadProgress().add('a', 1000).add('b', 3000);
  assert.equal(p.snapshot().fraction, 0);
  p.bytes('a', 500);
  near(p.snapshot().fraction, 500 / 4000 * DOWNLOAD_SHARE);
  p.done('a');
  p.bytes('b', 3000);
  near(p.snapshot().fraction, DOWNLOAD_SHARE);
  p.stage('compile');
  near(p.snapshot().fraction, DOWNLOAD_SHARE);
  p.stage('done');
  assert.equal(p.snapshot().fraction, 1);
});

test('load progress: a larger real size or more bytes than expected never pass 100 %, and the bar never goes back', () => {
  const p = createLoadProgress().add('a', 1000).add('b', 1000);
  p.bytes('a', 900);
  const before = p.snapshot().fraction;
  // Content-Length says the file is bigger than expected: the share drops, the bar holds.
  p.bytes('a', 900, 9000);
  assert.equal(p.snapshot().fraction, before);
  p.bytes('b', 5000);
  p.bytes('a', 20000);
  const s = p.snapshot();
  assert.ok(s.fraction <= DOWNLOAD_SHARE + 1e-12);
  assert.equal(s.loaded, s.total);
  // Bytes after done do not count again.
  p.done('a'); p.bytes('a', 1e9);
  assert.equal(p.snapshot().total, 20000 + 5000);
});

test('load progress: part() moves a task counted in files', () => {
  const p = createLoadProgress().add('textures', 6000).add('data', 2000);
  p.part('textures', .5);
  near(p.snapshot().loaded, 3000);
  p.part('textures', 2);
  near(p.snapshot().loaded, 6000);
});

test('load progress: listeners hear every change', () => {
  const p = createLoadProgress();
  let calls = 0;
  const off = p.subscribe(() => calls++);
  p.add('a', 10); p.bytes('a', 5); p.done('a'); p.stage('compile');
  assert.equal(calls, 4);
  off(); p.stage('done');
  assert.equal(calls, 4);
});

test('load progress: the label is a rounded, clamped percent with no words', () => {
  assert.equal(progressLabel({ fraction: .244, loaded: 2.5e6, total: 10.25e6, stage: 'download' }), '24\u00a0%');
  assert.equal(progressLabel({ fraction: 0, loaded: 0, total: 0, stage: 'download' }), '0\u00a0%');
  assert.equal(progressLabel({ fraction: .9, stage: 'compile' }), '90\u00a0%');
  assert.equal(progressLabel({ fraction: 1, stage: 'done' }), '100\u00a0%');
  assert.equal(progressLabel({ fraction: 1.4 }), '100\u00a0%');
  const p = createLoadProgress();
  p.add('a', 100); p.bytes('a', 50);
  assert.equal(progressLabel(p.snapshot()), '45\u00a0%');
  for (const fraction of [0, .33, .9, 1]) assert.doesNotMatch(progressLabel({ fraction }), /\p{L}/u);
});

test('load progress: every download before the first frame is registered up front', () => {
  const p = createLoadProgress();
  registerLoadTasks(p);
  for (const [file] of DATA_FILES) p.done(`data:${file}`);
  // Data alone is a small part: app code, textures and the HDRI still count.
  assert.ok(p.snapshot().fraction < .3 * DOWNLOAD_SHARE);
  for (const key of ['app', 'textures', 'hdri']) p.done(key);
  near(p.snapshot().fraction, DOWNLOAD_SHARE);
  const summer = createLoadProgress(), winter = createLoadProgress();
  registerLoadTasks(summer, { summer: true }); registerLoadTasks(winter);
  assert.ok(summer.snapshot().total > winter.snapshot().total);
});
