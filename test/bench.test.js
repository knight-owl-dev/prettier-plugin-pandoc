// What `bench-compare` makes of its turns.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { median, medianRange } from '../tools/bench/median.mjs';

const TWELVE = [5, 11, 1, 8, 3, 10, 12, 2, 7, 4, 9, 6];

test('a median is the middle one, or halfway between two', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median(TWELVE), 6.5);
  assert.equal(median([]), Number.NaN);
});

test('its range leaves out as many at each end as chance allows', () => {
  // Two or fewer of 12 on one side of the median: 1.9%. Three or fewer: 7.3%.
  assert.deepEqual(medianRange(TWELVE), [3, 10]);
  assert.deepEqual(medianRange([2, 1, 6, 4, 3, 5]), [1, 6]);
});

test('a range of few times is all of them, and of none is no number', () => {
  assert.deepEqual(medianRange([2, 1]), [1, 2]);
  assert.deepEqual(medianRange([]), [Number.NaN, Number.NaN]);
});
