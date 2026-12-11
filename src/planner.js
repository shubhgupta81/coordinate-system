export const SCAN_SCHEMA = 'fieldnote.scan.v1';
export const DEFAULT_MAX_SLOPE_DEG = 35;

export function validateScan(scan) {
  if (!scan || scan.schema !== SCAN_SCHEMA || scan.units !== 'm') throw new Error('Unsupported scan file. Expected Fieldnote scan v1 in meters.');
  if (scan.frame?.x !== 'right' || scan.frame?.y !== 'forward' || scan.frame?.z !== 'up') throw new Error('Scan coordinate frame must be X right, Y forward, Z up.');
  if (!Number.isInteger(scan.width) || !Number.isInteger(scan.height) || scan.width < 2 || scan.height < 2 || scan.width * scan.height > 250_000) throw new Error('Scan dimensions are invalid or too large.');
  if (!Number.isFinite(scan.cellSize) || scan.cellSize < 0.05 || scan.cellSize > 10) throw new Error('Scan cell size must be between 0.05 m and 10 m.');
  if (!scan.origin || ![scan.origin.x, scan.origin.y, scan.origin.z].every(Number.isFinite)) throw new Error('Scan origin is missing or invalid.');
  if (!Array.isArray(scan.cells) || scan.cells.length === 0 || scan.cells.length > scan.width * scan.height) throw new Error('Scan must contain at least one valid mapped cell.');
  const seen = new Set();
  for (const cell of scan.cells) {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y) || cell.x < 0 || cell.x >= scan.width || cell.y < 0 || cell.y >= scan.height) throw new Error('A scan cell has coordinates outside the map.');
    if (!Number.isFinite(cell.z) || Math.abs(cell.z) > 10_000) throw new Error('A scan cell contains an invalid elevation.');
    if (typeof cell.observed !== 'boolean' || typeof cell.walkable !== 'boolean' || typeof cell.blocked !== 'boolean') throw new Error('Each scan cell needs observed, walkable, and blocked flags.');
    const key = keyOf(cell.x, cell.y);
    if (seen.has(key)) throw new Error('Scan contains duplicate cells.');
    seen.add(key);
  }
  return scan;
}

export function keyOf(x, y) { return `${x},${y}`; }

export function coordinateForCell(scan, cell) {
  const data = scan.cellsByKey instanceof Map ? scan.cellsByKey.get(keyOf(cell.x, cell.y)) : scan.cells.find(item => item.x === cell.x && item.y === cell.y);
  if (!data) return null;
  return {
    x: scan.origin.x + cell.x * scan.cellSize,
    y: scan.origin.y + cell.y * scan.cellSize,
    z: scan.origin.z + data.z
  };
}

function routeNode(cellsByKey, x, y) {
  const cell = cellsByKey.get(keyOf(x, y));
  return cell?.observed && cell.walkable && !cell.blocked ? cell : null;
}

function edgeCost(scan, a, b) {
  const horizontal = scan.cellSize * Math.hypot(b.x - a.x, b.y - a.y);
  return Math.hypot(horizontal, b.z - a.z);
}

function heuristic(scan, a, b) {
  const horizontal = scan.cellSize * Math.hypot(b.x - a.x, b.y - a.y);
  return Math.hypot(horizontal, b.z - a.z);
}

function gradeAllowed(scan, a, b, maxSlopeDeg) {
  const horizontal = scan.cellSize * Math.hypot(b.x - a.x, b.y - a.y);
  if (horizontal === 0) return false;
  return Math.atan2(Math.abs(b.z - a.z), horizontal) * 180 / Math.PI <= maxSlopeDeg;
}

export function findShortestPath(rawScan, start, goal, options = {}) {
  const scan = validateScan(rawScan);
  const cellsByKey = new Map(scan.cells.map(cell => [keyOf(cell.x, cell.y), cell]));
  const maxSlopeDeg = options.maxSlopeDeg ?? DEFAULT_MAX_SLOPE_DEG;
  if (!Number.isFinite(maxSlopeDeg) || maxSlopeDeg <= 0 || maxSlopeDeg > 90) throw new Error('Maximum slope must be greater than 0° and no more than 90°.');
  if (!start || !goal || ![start.x, start.y, goal.x, goal.y].every(Number.isInteger)) throw new Error('Start and destination must be integer map cells.');
  const startNode = routeNode(cellsByKey, start.x, start.y);
  const goalNode = routeNode(cellsByKey, goal.x, goal.y);
  if (!startNode) throw new Error('Start point is not an observed, walkable cell.');
  if (!goalNode) throw new Error('Destination is unknown, blocked, or not marked walkable.');

  const startKey = keyOf(start.x, start.y);
  const goalKey = keyOf(goal.x, goal.y);
  const open = new Map([[startKey, { ...startNode, f: heuristic(scan, startNode, goalNode) }]]);
  const cameFrom = new Map();
  const gScore = new Map([[startKey, 0]]);
  const closed = new Set();

  while (open.size) {
    let currentKey;
    let current;
    for (const [key, node] of open) if (!current || node.f < current.f) { current = node; currentKey = key; }
    if (currentKey === goalKey) {
      const path = [goalNode];
      let cursor = goalKey;
      while (cameFrom.has(cursor)) {
        cursor = cameFrom.get(cursor);
        path.unshift(cellsByKey.get(cursor));
      }
      const distanceMeters = path.slice(1).reduce((sum, cell, index) => sum + edgeCost(scan, path[index], cell), 0);
      return {
        cells: path.map(({ x, y, z }) => ({ x, y, z })),
        distanceMeters,
        verticalChangeMeters: goalNode.z - startNode.z,
        waypointCount: path.length - 1
      };
    }
    open.delete(currentKey);
    closed.add(currentKey);
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const x = current.x + dx;
      const y = current.y + dy;
      const next = routeNode(cellsByKey, x, y);
      if (!next || closed.has(keyOf(x, y)) || !gradeAllowed(scan, current, next, maxSlopeDeg)) continue;
      if (dx !== 0 && dy !== 0 && (!routeNode(cellsByKey, current.x + dx, current.y) || !routeNode(cellsByKey, current.x, current.y + dy))) continue;
      const nextKey = keyOf(x, y);
      const candidate = gScore.get(currentKey) + edgeCost(scan, current, next);
      if (candidate >= (gScore.get(nextKey) ?? Infinity)) continue;
      cameFrom.set(nextKey, currentKey);
      gScore.set(nextKey, candidate);
      open.set(nextKey, { ...next, f: candidate + heuristic(scan, next, goalNode) });
    }
  }
  return null;
}
