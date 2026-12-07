import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandColumns } from './layout.ts';

test('bandColumns: one row while everything fits', () => {
  assert.deepEqual(bandColumns([3, 5, 4]), { rows: 1, cols: [3, 5, 4] });
  assert.deepEqual(bandColumns([16]), { rows: 1, cols: [16] });
});

test('bandColumns: boxes are never narrower than three tiles', () => {
  assert.deepEqual(bandColumns([1, 2]), { rows: 1, cols: [3, 3] });
  // rows=2 → 9 + 3 + 3 = 15 tiles in one line; the 3-project box stays 3 wide.
  assert.deepEqual(bandColumns([17, 6, 3]), { rows: 2, cols: [9, 3, 3] });
});

test('bandColumns: many boxes wrap onto more lines instead of becoming towers', () => {
  // 8 boxes in an 11-tile band: lines of short boxes, never 8-row columns.
  const { cols } = bandColumns([8, 8, 6, 5, 6, 3, 4, 3], 10.9);
  assert.ok(cols.every((c) => c >= 3));
  // 5 small boxes at 1440px: two lines of one-row boxes beat one line of three-row boxes.
  assert.deepEqual(bandColumns([3, 7, 1, 2, 2]), { rows: 1, cols: [3, 7, 3, 3, 3] });
});

test('bandColumns: default widths pin the real Ephemeris band (14, 4, 8, 4 projects)', () => {
  // At 1440px, 4 + 8 + 4 fits on a second line (16.75 <= 16.9), so two lines of one-row boxes
  // beat one line of three-row boxes. With the old 16.25 this was [5, 3, 3, 3]. If this fails,
  // the default width changed: check the map by eye before updating the expectation.
  assert.deepEqual(bandColumns([14, 4, 8, 4]), { rows: 1, cols: [14, 4, 8, 4] });
  // Below 1440px (11.5 tiles): two-row boxes, 7 + 3 on one line and 4 + 3 on the next.
  assert.deepEqual(bandColumns([14, 4, 8, 4], 11.5), { rows: 2, cols: [7, 3, 4, 3] });
});

test('bandColumns: a box never gets wider than the band', () => {
  const { cols } = bandColumns([40], 10.9);
  assert.ok(cols[0] <= 10);
});

test('bandColumns: empty input', () => {
  assert.deepEqual(bandColumns([]), { rows: 1, cols: [] });
});
