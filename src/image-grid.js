import { SCAN_SCHEMA, cellDimensions, validateScan } from './planner.js';

export const MIN_AREA_METERS = 1;
export const MAX_AREA_METERS = 10_000;
export const MIN_GRID_DIVISIONS = 4;
export const MAX_GRID_DIVISIONS = 60;

export const AREA_PRESETS = [
  { id: '1m', label: '1 m × 1 m', width: 1, height: 1, unit: 'm' },
  { id: '10m', label: '10 m × 10 m', width: 10, height: 10, unit: 'm' },
  { id: '100m', label: '100 m × 100 m', width: 100, height: 100, unit: 'm' },
  { id: '500m', label: '500 m × 500 m', width: 500, height: 500, unit: 'm' },
  { id: '1km', label: '1 km × 1 km', width: 1, height: 1, unit: 'km' },
  { id: '5km', label: '5 km × 5 km', width: 5, height: 5, unit: 'km' },
  { id: '10km', label: '10 km × 10 km', width: 10, height: 10, unit: 'km' }
];

export function toMeters(value, unit = 'm') {
  if (unit !== 'm' && unit !== 'km') throw new Error('Choose meters (m) or kilometers (km).');
  if (!Number.isFinite(value) || value <= 0) throw new Error('Area dimensions must be greater than zero.');
  return unit === 'km' ? value * 1_000 : value;
}

export function fromMeters(meters, unit = 'm') {
  return unit === 'km' ? meters / 1_000 : meters;
}

export function formatAxisNumber(meters, unit = 'm') {
  const value = fromMeters(meters, unit);
  if (Math.abs(value) < 1e-9) return '0';
  if (unit === 'km') return String(Number(value.toFixed(3)));
  return Number.isInteger(Number(value.toFixed(2)))
    ? Number(value.toFixed(0)).toLocaleString('en-US')
    : String(Number(value.toFixed(2)));
}

export function formatLength(meters, unit = 'm', { includeUnit = true } = {}) {
  const text = formatAxisNumber(meters, unit);
  return includeUnit ? `${text} ${unit}` : text;
}

export function computeGridCounts(areaWidthMeters, areaHeightMeters, divisions = 20) {
  if (!Number.isInteger(divisions) || divisions < MIN_GRID_DIVISIONS || divisions > MAX_GRID_DIVISIONS) {
    throw new Error(`Grid divisions must be an integer between ${MIN_GRID_DIVISIONS} and ${MAX_GRID_DIVISIONS}.`);
  }
  if (Math.abs(areaWidthMeters - areaHeightMeters) < 1e-6) {
    return { columns: divisions, rows: divisions };
  }
  if (areaWidthMeters >= areaHeightMeters) {
    return {
      columns: divisions,
      rows: Math.max(2, Math.min(MAX_GRID_DIVISIONS, Math.round(divisions * (areaHeightMeters / areaWidthMeters))))
    };
  }
  return {
    columns: Math.max(2, Math.min(MAX_GRID_DIVISIONS, Math.round(divisions * (areaWidthMeters / areaHeightMeters)))),
    rows: divisions
  };
}

export function computeTickIndices(cellCount) {
  if (cellCount <= 5) return Array.from({ length: cellCount + 1 }, (_, index) => index);
  const preferredSteps = [];
  for (const intervals of [5, 4, 6, 3, 2]) {
    if (cellCount % intervals === 0) preferredSteps.push(cellCount / intervals);
  }
  if (preferredSteps.length) {
    const step = preferredSteps[0];
    const indices = [];
    for (let index = 0; index <= cellCount; index += step) indices.push(index);
    return indices;
  }
  const intervals = Math.min(5, cellCount);
  const indices = new Set([0, cellCount]);
  for (let i = 1; i < intervals; i += 1) {
    indices.add(Math.round((i / intervals) * cellCount));
  }
  return [...indices].sort((a, b) => a - b);
}

export function createImageCoordinateScan({
  imageWidth,
  imageHeight,
  areaWidthMeters,
  areaHeightMeters,
  displayUnit = areaWidthMeters >= 1_000 || areaHeightMeters >= 1_000 ? 'km' : 'm',
  divisions = 20,
  filename = 'area-image',
  referenceElevationMeters = null
}) {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth < 1 || imageHeight < 1) {
    throw new Error('The uploaded image has invalid dimensions.');
  }
  if (!Number.isFinite(areaWidthMeters) || !Number.isFinite(areaHeightMeters)) {
    throw new Error('Enter valid numeric width and height values.');
  }
  if (
    areaWidthMeters < MIN_AREA_METERS || areaWidthMeters > MAX_AREA_METERS ||
    areaHeightMeters < MIN_AREA_METERS || areaHeightMeters > MAX_AREA_METERS
  ) {
    throw new Error('Area dimensions must be between 1 m and 10 km (10,000 m).');
  }
  if (displayUnit !== 'm' && displayUnit !== 'km') {
    throw new Error('Display unit must be m or km.');
  }
  if (referenceElevationMeters !== null && referenceElevationMeters !== undefined) {
    if (!Number.isFinite(referenceElevationMeters) || referenceElevationMeters < -500 || referenceElevationMeters > 10_000) {
      throw new Error('Reference elevation must be between -500 m and 10,000 m.');
    }
  }

  const { columns, rows } = computeGridCounts(areaWidthMeters, areaHeightMeters, divisions);
  const cellSizeX = areaWidthMeters / columns;
  const cellSizeY = areaHeightMeters / rows;
  if (cellSizeX < 0.01 || cellSizeY < 0.01) {
    throw new Error('Grid cells are smaller than 0.01 m. Reduce divisions or increase the area size.');
  }

  const cells = [];
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      cells.push({ x, y, z: 0, observed: true, walkable: true, blocked: false });
    }
  }

  return validateScan({
    schema: SCAN_SCHEMA,
    units: 'm',
    frame: { x: 'right', y: 'forward', z: 'up' },
    cellSize: cellSizeX,
    cellSizeY,
    origin: { x: 0, y: 0, z: 0 },
    width: columns,
    height: rows,
    cells,
    metadata: {
      source: 'image-coordinate-grid',
      mapType: '2d-image-grid',
      elevationAvailable: false,
      scaleSource: 'user-entered-area-bounds',
      areaWidthMeters,
      areaHeightMeters,
      displayUnit,
      imageWidth: Math.round(imageWidth),
      imageHeight: Math.round(imageHeight),
      imageName: String(filename || 'area-image'),
      referenceElevationMeters: Number.isFinite(referenceElevationMeters) ? referenceElevationMeters : null
    }
  });
}

export function imageCoordinateFromRatio(scan, rx, ry) {
  if (!scan || !Number.isFinite(rx) || !Number.isFinite(ry)) return null;
  const clampedRx = Math.min(1, Math.max(0, rx));
  const clampedRy = Math.min(1, Math.max(0, ry));
  const step = cellDimensions(scan);
  const totalWidth = scan.width * step.x;
  const totalHeight = scan.height * step.y;
  const xMeters = scan.origin.x + clampedRx * totalWidth;
  const yMeters = scan.origin.y + (1 - clampedRy) * totalHeight;
  const col = Math.min(scan.width - 1, Math.max(0, Math.floor(clampedRx * scan.width)));
  const row = Math.min(scan.height - 1, Math.max(0, Math.floor((1 - clampedRy) * scan.height)));
  return { xMeters, yMeters, col, row };
}
