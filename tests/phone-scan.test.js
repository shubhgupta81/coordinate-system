import test from 'node:test';
import assert from 'node:assert/strict';
import { createCameraTraceScan, frameDifference, nextCheckpoint } from '../src/phone-scan.js';
import { findShortestPath, validateScan } from '../src/planner.js';

test('turns a measured distance and heading into local X/Y coordinates', () => {
  assert.deepEqual(nextCheckpoint({ x: 0, y: 0 }, 2, 0), { x: 0, y: 2 });
  assert.deepEqual(nextCheckpoint({ x: 0, y: 2 }, 1.5, 90), { x: 1.5, y: 2 });
});

test('creates a saveable one-point map for a very small phone scan', () => {
  const scan = createCameraTraceScan([{ x: 0, y: 0 }]);
  assert.equal(validateScan(scan), scan);
  assert.equal(scan.width, 1);
  assert.equal(scan.height, 1);
  assert.equal(scan.metadata.elevationAvailable, false);
  assert.deepEqual(scan.metadata.startCell, { x: 0, y: 0 });
  assert.equal(scan.cells[0].walkable, true);
});

test('keeps the starting checkpoint as the origin when a trail begins at a nonzero offset', () => {
  const scan = createCameraTraceScan([{ x: 1.2, y: -0.8 }], { cellSize: 0.5 });
  assert.deepEqual(scan.metadata.startCell, { x: 0, y: 0 });
  assert.equal(scan.cells[0].x, scan.metadata.startCell.x);
  assert.equal(scan.cells[0].y, scan.metadata.startCell.y);
});

test('rasterizes a user-measured trail and routes only on that trail', () => {
  const scan = createCameraTraceScan([
    { x: 0, y: 0 },
    { x: 0, y: 2 },
    { x: 1.5, y: 2 }
  ], { cellSize: 0.5 });
  const route = findShortestPath(scan, scan.cells[0], scan.cells.at(-1));
  assert.ok(route);
  assert.ok(Math.abs(route.distanceMeters - 3.5) < 1e-9);
  assert.ok(scan.cells.every(cell => cell.z === 0 && cell.walkable));
});

test('measures visible frame changes without treating pixels as metric distance', () => {
  assert.equal(frameDifference(new Uint8Array([0, 255]), new Uint8Array([255, 0])), 1);
  assert.equal(frameDifference(new Uint8Array([24, 100]), new Uint8Array([24, 100])), 0);
  assert.equal(frameDifference(null, new Uint8Array([0])), null);
});
