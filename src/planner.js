export const SCAN_SCHEMA = 'fieldnote.scan.v1';
export const DEFAULT_MAX_SLOPE_DEG = 35;

export function validateScan(scan) {
  if (!scan || scan.schema !== SCAN_SCHEMA || scan.units !== 'm') throw new Error('Unsupported scan file. Expected Fieldnote scan v1 in meters.');
  if (scan.frame?.x !== 'right' || scan.frame?.y !== 'forward' || scan.frame?.z !== 'up') throw new Error('Scan coordinate frame must be X right, Y forward, Z up.');
  if (!Number.isInteger(scan.width) || !Number.isInteger(scan.height) || scan.width < 1 || scan.height < 1 || scan.width * scan.height > 250_000) throw new Error('Scan dimensions are invalid or too large.');
  if (!Number.isFinite(scan.cellSize) || scan.cellSize < 0.01 || scan.cellSize > 10_000) throw new Error('Scan cell size must be between 0.01 m and 10,000 m.');
  if (scan.cellSizeY !== undefined && (!Number.isFinite(scan.cellSizeY) || scan.cellSizeY < 0.01 || scan.cellSizeY > 10_000)) throw new Error('Scan vertical cell size must be between 0.01 m and 10,000 m.');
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

export function cellDimensions(scan) {
  return {
    x: scan.cellSize,
    y: scan.cellSizeY ?? scan.cellSize
  };
}

export function coordinateForCell(scan, cell) {
  const data = scan.cellsByKey instanceof Map ? scan.cellsByKey.get(keyOf(cell.x, cell.y)) : scan.cells.find(item => item.x === cell.x && item.y === cell.y);
  if (!data) return null;
  const step = cellDimensions(scan);
  return {
    x: scan.origin.x + (cell.x + 0.5) * step.x,
    y: scan.origin.y + (cell.y + 0.5) * step.y,
    z: scan.origin.z + data.z
  };
}

export function cellForRelativeCoordinate(rawScan, originCell, point) {
  const scan = rawScan?.cellsByKey instanceof Map ? rawScan : validateScan(rawScan);
  if (!originCell || !point || ![point.x, point.y, point.z].every(Number.isFinite)) return null;
  const findCell = (x, y) => scan.cellsByKey instanceof Map
    ? scan.cellsByKey.get(keyOf(x, y))
    : scan.cells.find(cell => cell.x === x && cell.y === y);
  const origin = findCell(originCell.x, originCell.y);
  if (!origin?.observed) return null;
  const step = cellDimensions(scan);
  const x = origin.x + Math.round(point.x / step.x);
  const y = origin.y + Math.round(point.y / step.y);
  const target = findCell(x, y);
  if (!target?.observed) return null;
  const targetCoordinate = coordinateForCell(scan, target);
  const originCoordinate = coordinateForCell(scan, origin);
  const measuredZ = targetCoordinate.z - originCoordinate.z;
  const verticalTolerance = Math.max(0.3, step.x, step.y);
  return Math.abs(measuredZ - point.z) <= verticalTolerance ? target : null;
}

function routeNode(cellsByKey, x, y, allowUnconfirmed = false) {
  const cell = cellsByKey.get(keyOf(x, y));
  return cell?.observed && !cell.blocked && (allowUnconfirmed || cell.walkable) ? cell : null;
}

function horizontalDistance(scan, a, b) {
  const step = cellDimensions(scan);
  return Math.hypot((b.x - a.x) * step.x, (b.y - a.y) * step.y);
}

function edgeCost(scan, a, b) {
  return Math.hypot(horizontalDistance(scan, a, b), b.z - a.z);
}

function heuristic(scan, a, b) {
  return Math.hypot(horizontalDistance(scan, a, b), b.z - a.z);
}

function gradeAllowed(scan, a, b, maxSlopeDeg) {
  const horizontal = horizontalDistance(scan, a, b);
  if (horizontal === 0) return false;
  return Math.atan2(Math.abs(b.z - a.z), horizontal) * 180 / Math.PI <= maxSlopeDeg;
}

class MinHeap {
  nodes = [];

  get size() { return this.nodes.length; }

  push(node) {
    let index = this.nodes.push(node) - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.nodes[parent].f <= node.f) break;
      this.nodes[index] = this.nodes[parent];
      index = parent;
    }
    this.nodes[index] = node;
  }

  pop() {
    if (!this.nodes.length) return null;
    const first = this.nodes[0];
    const last = this.nodes.pop();
    if (this.nodes.length && last) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1, right = left + 1;
        if (left >= this.nodes.length) break;
        const child = right < this.nodes.length && this.nodes[right].f < this.nodes[left].f ? right : left;
        if (this.nodes[child].f >= last.f) break;
        this.nodes[index] = this.nodes[child];
        index = child;
      }
      this.nodes[index] = last;
    }
    return first;
  }
}

export function findShortestPath(rawScan, start, goal, options = {}) {
  const scan = validateScan(rawScan);
  const cellsByKey = new Map(scan.cells.map(cell => [keyOf(cell.x, cell.y), cell]));
  const maxSlopeDeg = options.maxSlopeDeg ?? DEFAULT_MAX_SLOPE_DEG;
  const allowUnconfirmed = options.allowUnconfirmed === true;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  if (!Number.isFinite(maxSlopeDeg) || maxSlopeDeg <= 0 || maxSlopeDeg > 90) throw new Error('Maximum slope must be greater than 0° and no more than 90°.');
  if (!start || !goal || ![start.x, start.y, goal.x, goal.y].every(Number.isInteger)) throw new Error('Start and destination must be integer map cells.');
  const startNode = routeNode(cellsByKey, start.x, start.y, allowUnconfirmed);
  const goalNode = routeNode(cellsByKey, goal.x, goal.y, allowUnconfirmed);
  if (!startNode) throw new Error('Start point is not an observed, walkable cell.');
  if (!goalNode) throw new Error('Destination is unknown, blocked, or not marked walkable.');

  const startKey = keyOf(start.x, start.y);
  const goalKey = keyOf(goal.x, goal.y);
  const open = new MinHeap();
  open.push({ ...startNode, g: 0, f: heuristic(scan, startNode, goalNode) });
  const cameFrom = new Map();
  const gScore = new Map([[startKey, 0]]);
  const closed = new Set();

  while (open.size) {
    const current = open.pop();
    const currentKey = keyOf(current.x, current.y);
    if (closed.has(currentKey) || current.g !== gScore.get(currentKey)) continue;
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
    closed.add(currentKey);
    if (closed.size % 256 === 0) onProgress({ visited: closed.size, total: scan.cells.length, frontier: open.size });
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const x = current.x + dx;
      const y = current.y + dy;
      const next = routeNode(cellsByKey, x, y, allowUnconfirmed);
      if (!next || closed.has(keyOf(x, y)) || !gradeAllowed(scan, current, next, maxSlopeDeg)) continue;
      if (dx !== 0 && dy !== 0 && (!routeNode(cellsByKey, current.x + dx, current.y, allowUnconfirmed) || !routeNode(cellsByKey, current.x, current.y + dy, allowUnconfirmed))) continue;
      const nextKey = keyOf(x, y);
      const candidate = gScore.get(currentKey) + edgeCost(scan, current, next);
      if (candidate >= (gScore.get(nextKey) ?? Infinity)) continue;
      cameFrom.set(nextKey, currentKey);
      gScore.set(nextKey, candidate);
      open.push({ ...next, g: candidate, f: candidate + heuristic(scan, next, goalNode) });
    }
  }
  return null;
}
