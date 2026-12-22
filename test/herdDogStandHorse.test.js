// Bark sweep, horses, the dog standing (herdDogWorld.js sweep): 16 angles at 1.5, 3 and 5 m from every
// horse of the group plus the middle, seeds 1 to 4, with cars and the player's own collision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sweep } from './herdDogWorld.js';

sweep('horse', false, { test, assert });
