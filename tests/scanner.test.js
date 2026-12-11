import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDepthSupport, invertRigidTransform, sampleDepthView, scanPointsToGrid, transformPoint } from '../src/scanner.js';

test('detects unsupported browser without requesting camera permission', async () => {
  const result = await detectDepthSupport(null);
  assert.equal(result.supported, false);
  assert.equal(result.code, 'no-webxr');
});

test('rigid camera transforms invert translation and rotation', () => {
  const identityWithTranslation = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, -2, 3, 1]);
  const inverse = invertRigidTransform(identityWithTranslation);
  const point = transformPoint(identityWithTranslation, { x: 2, y: 5, z: -1 });
  const back = transformPoint(inverse, point);
  assert.ok(Math.abs(back.x - 2) < 1e-6);
  assert.ok(Math.abs(back.y - 5) < 1e-6);
  assert.ok(Math.abs(back.z + 1) < 1e-6);
});

test('projects depth samples into the scan-start X-right, Y-forward, Z-up frame', () => {
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const frame = {};
  const view = { projectionMatrix: identity };
  const pose = { transform: { matrix: identity } };
  const info = { width: 10, height: 10, normDepthBufferFromNormView: { matrix: identity }, getDepthInMeters: () => 2 };
  const points = sampleDepthView(frame, view, pose, info, identity, 5, 5);
  assert.equal(points.length, 9);
  const center = points.find(point => Math.abs(point.x) < 1e-8 && Math.abs(point.y - 2) < 1e-8 && Math.abs(point.z) < 1e-8);
  assert.ok(center);
});

test('converts captured points to map cells and leaves walkability unconfirmed', () => {
  const points = [];
  for (let x = -1; x <= 1; x += 0.2) for (let y = -1; y <= 1; y += 0.2) points.push({ x, y, z: 0.25 });
  const scan = scanPointsToGrid(points, 0.5);
  assert.equal(scan.schema, 'fieldnote.scan.v1');
  assert.equal(scan.frame.z, 'up');
  assert.ok(scan.width >= 2 && scan.height >= 2);
  assert.ok(scan.cells.length >= 4);
  assert.ok(scan.cells.every(cell => cell.observed && !cell.walkable && !cell.blocked));
  assert.equal(scan.origin.z, 0);
});

test('rejects scans that are too small or only span one axis', () => {
  assert.throws(() => scanPointsToGrid([{ x: 0, y: 0, z: 0 }]), /too sparse/);
  const line = Array.from({ length: 20 }, (_, i) => ({ x: i * 0.2, y: 0, z: 0 }));
  assert.throws(() => scanPointsToGrid(line), /both the X and Y directions/);
});

test('allows a single measured cell to be saved as a partial section', () => {
  const scan = scanPointsToGrid([{ x: 0, y: 0, z: 0 }], 0.5, { allowPartial: true });
  assert.equal(scan.width, 1);
  assert.equal(scan.height, 1);
  assert.equal(scan.metadata.partial, true);
});
