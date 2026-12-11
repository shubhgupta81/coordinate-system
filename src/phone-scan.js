const MAX_CHECKPOINTS = 1_000;
const MAX_TRACE_CELLS = 40_000;

function rounded(value) { return Math.round(value * 1_000) / 1_000; }

export function nextCheckpoint(previous, distanceMeters, headingDegrees) {
  if (!previous || !Number.isFinite(previous.x) || !Number.isFinite(previous.y)) throw new Error('The previous camera checkpoint is invalid.');
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0 || distanceMeters > 1_000) throw new Error('Enter a distance greater than zero and no more than 1,000 m.');
  if (!Number.isFinite(headingDegrees)) throw new Error('Choose a direction from the starting heading.');
  const angle = headingDegrees * Math.PI / 180;
  return {
    x: rounded(previous.x + Math.sin(angle) * distanceMeters),
    y: rounded(previous.y + Math.cos(angle) * distanceMeters)
  };
}

export function createCameraTraceScan(checkpoints, { cellSize = 0.5, frameChanges = [] } = {}) {
  if (!Array.isArray(checkpoints) || checkpoints.length < 1 || checkpoints.length > MAX_CHECKPOINTS) throw new Error('Save at least one camera checkpoint.');
  if (!Number.isFinite(cellSize) || cellSize < 0.1 || cellSize > 10) throw new Error('Map resolution must be between 0.1 m and 10 m.');
  if (checkpoints.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new Error('A camera checkpoint has an invalid position.');

  const buckets = new Map();
  let samples = 0;
  const addPoint = (x, y) => {
    const gridX = Math.floor(x / cellSize);
    const gridY = Math.floor(y / cellSize);
    const key = `${gridX},${gridY}`;
    if (!buckets.has(key)) buckets.set(key, { x: gridX, y: gridY, z: 0, observed: true, walkable: true, blocked: false });
  };

  addPoint(checkpoints[0].x, checkpoints[0].y);
  for (let index = 1; index < checkpoints.length; index += 1) {
    const from = checkpoints[index - 1];
    const to = checkpoints[index];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(length / (cellSize / 2)));
    samples += steps;
    if (samples > MAX_TRACE_CELLS) throw new Error('This camera trace is too long to process on this phone. Save it in smaller sections.');
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      addPoint(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    }
  }
  if (buckets.size > MAX_TRACE_CELLS) throw new Error('This camera trace creates too many cells. Save it in smaller sections.');

  const cells = [...buckets.values()];
  const startX = Math.floor(checkpoints[0].x / cellSize);
  const startY = Math.floor(checkpoints[0].y / cellSize);
  const minX = Math.min(...cells.map(cell => cell.x));
  const minY = Math.min(...cells.map(cell => cell.y));
  const maxX = Math.max(...cells.map(cell => cell.x));
  const maxY = Math.max(...cells.map(cell => cell.y));
  for (const cell of cells) { cell.x -= minX; cell.y -= minY; }

  return {
    schema: 'fieldnote.scan.v1',
    units: 'm',
    frame: { x: 'right', y: 'forward', z: 'up' },
    cellSize,
    origin: { x: minX * cellSize, y: minY * cellSize, z: 0 },
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    cells,
    metadata: {
      source: 'phone-camera-measured-trace',
      mapType: '2d-trail',
      checkpointCount: checkpoints.length,
      frameChanges: frameChanges.filter(Number.isFinite),
      elevationAvailable: false,
      scaleSource: 'user-entered-distance',
      startCell: { x: startX - minX, y: startY - minY }
    }
  };
}

export function captureLumaSignature(video, width = 32, height = 18) {
  if (!globalThis.document || !video?.videoWidth || !video?.videoHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(video, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  const signature = new Uint8Array(width * height);
  for (let index = 0, pixel = 0; index < rgba.length; index += 4, pixel += 1) {
    signature[pixel] = Math.round(rgba[index] * 0.2126 + rgba[index + 1] * 0.7152 + rgba[index + 2] * 0.0722);
  }
  return signature;
}

export function frameDifference(previous, current) {
  if (!previous || !current || previous.length !== current.length || previous.length === 0) return null;
  let difference = 0;
  for (let index = 0; index < previous.length; index += 1) difference += Math.abs(previous[index] - current[index]);
  return difference / previous.length / 255;
}
