import test from 'node:test';
import assert from 'node:assert/strict';
import { cellForRelativeCoordinate, coordinateForCell, findShortestPath, validateScan } from '../src/planner.js';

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

test('finds a shortest path across a larger mapped grid', () => {
  const side = 80;
  const result = findShortestPath(makeScan(side, side), { x: 0, y: 0 }, { x: side - 1, y: side - 1 });
  assert.equal(result.waypointCount, side - 1);
  assert.ok(Math.abs(result.distanceMeters - Math.sqrt(2) * (side - 1)) < 1e-8);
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

test('can route through observed cells without per-cell confirmation while keeping unknown cells closed', () => {
  const scan = makeScan(3, 1, () => ({ walkable: false }));
  const allowed = findShortestPath(scan, { x: 0, y: 0 }, { x: 2, y: 0 }, { allowUnconfirmed: true });
  assert.ok(allowed);
  scan.cells[1].observed = false;
  assert.equal(findShortestPath(scan, { x: 0, y: 0 }, { x: 2, y: 0 }, { allowUnconfirmed: true }), null);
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
  assert.deepEqual(coordinateForCell(clean, { x: 2, y: 1 }), { x: 2.5, y: 1.5, z: 0 });
});

test('resolves entered XYZ coordinates relative to the selected origin cell', () => {
  const scan = makeScan(4, 4, (x, y) => ({ z: x === 2 && y === 3 ? 0.5 : 0 }));
  const origin = scan.cells.find(cell => cell.x === 1 && cell.y === 1);
  const target = cellForRelativeCoordinate(scan, origin, { x: 1, y: 2, z: 0.5 });
  assert.deepEqual({ x: target.x, y: target.y }, { x: 2, y: 3 });
  assert.equal(cellForRelativeCoordinate(scan, origin, { x: 99, y: 2, z: 0 }), null);
  assert.equal(cellForRelativeCoordinate(scan, origin, { x: 1, y: 2, z: 3 }), null);
});

test('supports rectangular cell dimensions and large kilometer-scale grids', () => {
  const rect = {
    schema: 'fieldnote.scan.v1',
    units: 'm',
    frame: { x: 'right', y: 'forward', z: 'up' },
    cellSize: 250,
    cellSizeY: 500,
    origin: { x: 0, y: 0, z: 0 },
    width: 4,
    height: 2,
    cells: [
      { x: 0, y: 0, z: 0, observed: true, walkable: true, blocked: false },
      { x: 1, y: 0, z: 0, observed: true, walkable: true, blocked: false },
      { x: 0, y: 1, z: 0, observed: true, walkable: true, blocked: false },
      { x: 1, y: 1, z: 0, observed: true, walkable: true, blocked: false }
    ]
  };
  assert.equal(validateScan(rect), rect);
  assert.deepEqual(coordinateForCell(rect, { x: 1, y: 1 }), { x: 375, y: 750, z: 0 });
  const route = findShortestPath(rect, { x: 0, y: 0 }, { x: 1, y: 1 });
  assert.ok(route);
  assert.ok(Math.abs(route.distanceMeters - Math.hypot(250, 500)) < 1e-8);
});
