import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGridCounts,
  computeTickIndices,
  createImageCoordinateScan,
  formatAxisNumber,
  formatLength,
  fromMeters,
  imageCoordinateFromRatio,
  toMeters
} from '../src/image-grid.js';
import { coordinateForCell, findShortestPath, validateScan } from '../src/planner.js';

test('converts area units cleanly between meters and kilometers', () => {
  assert.equal(toMeters(1, 'm'), 1);
  assert.equal(toMeters(1, 'km'), 1_000);
  assert.equal(toMeters(10, 'km'), 10_000);
  assert.equal(fromMeters(500, 'km'), 0.5);
  assert.equal(formatAxisNumber(250, 'km'), '0.25');
  assert.equal(formatLength(1000, 'km'), '1 km');
  assert.throws(() => toMeters(0, 'm'), /greater than zero/);
});

test('builds valid image coordinate scans from 1 m up to 10 km', () => {
  const micro = createImageCoordinateScan({
    imageWidth: 800, imageHeight: 600, areaWidthMeters: 1, areaHeightMeters: 1, displayUnit: 'm', divisions: 10
  });
  assert.equal(validateScan(micro), micro);
  assert.equal(micro.cellSize, 0.1);
  assert.equal(micro.width, 10);
  assert.equal(micro.height, 10);
  assert.equal(micro.metadata.elevationAvailable, false);

  const valley = createImageCoordinateScan({
    imageWidth: 1920, imageHeight: 1080, areaWidthMeters: 1_000, areaHeightMeters: 1_000, displayUnit: 'km', divisions: 20, referenceElevationMeters: 3162
  });
  assert.equal(validateScan(valley), valley);
  assert.equal(valley.cellSize, 50);
  assert.equal(valley.width, 20);
  assert.equal(valley.height, 20);
  assert.equal(valley.metadata.displayUnit, 'km');
  assert.equal(valley.metadata.referenceElevationMeters, 3162);

  const macro = createImageCoordinateScan({
    imageWidth: 1600, imageHeight: 900, areaWidthMeters: 10_000, areaHeightMeters: 10_000, displayUnit: 'km', divisions: 20
  });
  assert.equal(validateScan(macro), macro);
  assert.equal(macro.cellSize, 500);
  assert.equal(macro.cells.length, 400);
});

test('rejects area dimensions outside 1 m to 10 km and scales rectangular grids proportionally', () => {
  assert.throws(() => createImageCoordinateScan({
    imageWidth: 400, imageHeight: 300, areaWidthMeters: 0.5, areaHeightMeters: 10
  }), /1 m and 10 km/);
  assert.throws(() => createImageCoordinateScan({
    imageWidth: 400, imageHeight: 300, areaWidthMeters: 10_001, areaHeightMeters: 1_000
  }), /1 m and 10 km/);

  const counts = computeGridCounts(2_000, 1_000, 20);
  assert.deepEqual(counts, { columns: 20, rows: 10 });
  const rect = createImageCoordinateScan({
    imageWidth: 1000, imageHeight: 500, areaWidthMeters: 2_000, areaHeightMeters: 1_000, displayUnit: 'km', divisions: 20
  });
  assert.equal(rect.cellSize, 100);
  assert.equal(rect.cellSizeY, 100);
  assert.deepEqual(coordinateForCell(rect, { x: 19, y: 9 }), { x: 1950, y: 950, z: 0 });
});

test('routes across an image grid and avoids user-marked blocked cells', () => {
  const scan = createImageCoordinateScan({
    imageWidth: 800, imageHeight: 800, areaWidthMeters: 1_000, areaHeightMeters: 1_000, displayUnit: 'km', divisions: 10
  });
  const block = scan.cells.find(cell => cell.x === 1 && cell.y === 0);
  block.blocked = true;
  block.walkable = false;

  const route = findShortestPath(scan, { x: 0, y: 0 }, { x: 2, y: 0 });
  assert.ok(route);
  assert.ok(route.cells.every(cell => !(cell.x === 1 && cell.y === 0)));
  assert.ok(route.distanceMeters > 200);
});

test('maps normalized image ratios and computes clean axis ticks', () => {
  const scan = createImageCoordinateScan({
    imageWidth: 600, imageHeight: 400, areaWidthMeters: 1_000, areaHeightMeters: 500, displayUnit: 'km', divisions: 20
  });
  const bottomLeft = imageCoordinateFromRatio(scan, 0, 1);
  assert.deepEqual({ col: bottomLeft.col, row: bottomLeft.row }, { col: 0, row: 0 });
  assert.equal(bottomLeft.xMeters, 0);
  assert.equal(bottomLeft.yMeters, 0);

  const topRight = imageCoordinateFromRatio(scan, 1, 0);
  assert.deepEqual({ col: topRight.col, row: topRight.row }, { col: 19, row: 9 });
  assert.equal(topRight.xMeters, 1_000);
  assert.equal(topRight.yMeters, 500);

  assert.deepEqual(computeTickIndices(20), [0, 4, 8, 12, 16, 20]);
  assert.deepEqual(computeTickIndices(10), [0, 2, 4, 6, 8, 10]);
});
