import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { warmUp } from '../src/warmUp.js';

test('warm-up: draws one frame, then waits for the next animation frame', async () => {
  const log = [];
  await warmUp(t => log.push(['frame', t]), { now: () => 42, nextFrame: async () => log.push(['next']) });
  assert.deepEqual(log, [['frame', 42], ['next']]);
});

test('warm-up: a failing frame does not stop the start (the loop draws it again)', async () => {
  const warn = console.warn; const warned = [];
  console.warn = (...args) => warned.push(args);
  try {
    await warmUp(() => { throw new Error('boom'); }, { nextFrame: async () => {} });
  } finally { console.warn = warn; }
  assert.equal(warned.length, 1);
});

test('warm-up: main.js draws it after compileAsync and the dog-model wait, before the button is enabled', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const order = ['await settleDogModelTask(', 'await renderer.compileAsync(', 'await warmUp(frame)', "loadProgress.stage('done')", 'renderer.setAnimationLoop(frame)', 'enter.disabled = false'].map(s => main.indexOf(s));
  assert.ok(order.every(i => i > 0), String(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});
