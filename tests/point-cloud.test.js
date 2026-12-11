import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePointCloud } from '../src/point-cloud.js';

test('reads an XYZ CSV with a header', () => {
  assert.deepEqual(parsePointCloud('x,y,z\n0.1,0.2,0.3\n1,2,3', 'map.csv'), [
    { x: 0.1, y: 0.2, z: 0.3 }, { x: 1, y: 2, z: 3 }
  ]);
});

test('reads ASCII PLY points with named coordinate properties', () => {
  const ply = [
    'ply', 'format ascii 1.0', 'element vertex 2',
    'property float x', 'property float y', 'property float z', 'end_header',
    '0 1 2', '-1.5 3 4.2'
  ].join('\n');
  assert.deepEqual(parsePointCloud(ply, 'scan.ply'), [
    { x: 0, y: 1, z: 2 }, { x: -1.5, y: 3, z: 4.2 }
  ]);
});

test('rejects binary PLY and non-metric or malformed coordinates', () => {
  assert.throws(() => parsePointCloud('ply\nformat binary_little_endian 1.0\nend_header\n', 'scan.ply'), /ASCII PLY/);
  assert.throws(() => parsePointCloud('0,1,nope', 'scan.csv'), /finite coordinates/);
  assert.throws(() => parsePointCloud('20000 0 0', 'scan.xyz'), /10,000 m/);
});
