import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinateForCell, findShortestPath, validateScan } from '../src/planner.js';

function makeScan(width, height, update = () => ({})) {
  const cells = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    cells.push({ x, y, z: 0, observed: true, walkable: true, blocked: false, ...update(x, y) });
  }
  return { schema: 'fieldnote.scan.v1', units: 'm', frame: { x: 'right', y: 'forward', z: 'up' }, cellSize: 1, origin: { x: 0, y: 0, z: 0 }, width, height, cells };
}

test('finds the shortest unobstructed diagonal route and reports measurements', () => {
  const result = findShortestPath(makeScan(4, 4), { x: 0, y: 0 }, { x: 3, y: 3 });
  assert.equal(result.waypointCount, 3);
  assert.ok(Math.abs(result.distanceMeters - Math.sqrt(2) * 3) < 1e-9);
  assert.equal(result.verticalChangeMeters, 0);
});

test('routes around blocked cells without cutting diagonal corners', () => {
  const scan = makeScan(3, 3, (x, y) => x === 1 && y === 0 ? { blocked: true, walkable: false } : {});
  const result = findShortestPath(scan, { x: 0, y: 0 }, { x: 2, y: 0 });
  assert.ok(result);
  assert.ok(result.cells.every(({ x, y }) => !(x === 1 && y === 0)));
  assert.ok(result.waypointCount > 2);
});

test('unknown cells are not treated as free space', () => {
  const scan = makeScan(3, 3, (x) => x === 1 ? { observed: false, walkable: false } : {});
  assert.equal(findShortestPath(scan, { x: 0, y: 1 }, { x: 2, y: 1 }), null);
});

test('enforces a maximum slope and rejects an unwalkable destination', () => {
  const steep = makeScan(2, 2, (x, y) => x === 1 ? { z: 4 } : {});
  assert.equal(findShortestPath(steep, { x: 0, y: 0 }, { x: 1, y: 0 }), null);
  const blocked = makeScan(2, 2, x => x === 1 ? { blocked: true, walkable: false } : {});
  assert.throws(() => findShortestPath(blocked, { x: 0, y: 0 }, { x: 1, y: 0 }), /Destination is unknown/);
});

test('validates scan schema, unique cells, and metric coordinates', () => {
  const scan = makeScan(2, 2);
  assert.equal(validateScan(scan), scan);
  scan.cells[1] = { ...scan.cells[0] };
  assert.throws(() => validateScan(scan), /duplicate cells/);
  const clean = makeScan(3, 3);
  assert.deepEqual(coordinateForCell(clean, { x: 2, y: 1 }), { x: 2, y: 1, z: 0 });
});
