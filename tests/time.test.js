import test from 'node:test';
import assert from 'node:assert/strict';
import { timeLeft } from '../src/media/time.js';

test('the time left reads naturally', () => {
  assert.equal(timeLeft(5), 'Almost done');
  assert.equal(timeLeft(34), 'About 40 seconds left');
  assert.equal(timeLeft(62), 'About a minute left');
  assert.equal(timeLeft(700), 'About 12 minutes left');
  assert.equal(timeLeft(4000), 'About an hour left');
});
