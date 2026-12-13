import { cellForRelativeCoordinate, coordinateForCell, findShortestPath, validateScan } from './src/planner.js';
import { detectDepthSupport, scanPointsToGrid, startDepthScan as beginDepthScan } from './src/scanner.js';
import { captureLumaSignature, createCameraTraceScan, frameDifference, nextCheckpoint } from './src/phone-scan.js';
import { parsePointCloud, parsePointCloudBuffer } from './src/point-cloud.js';
import { initHeroEffects } from './src/hero-effects.js?v=tilt-strong-1';

const $ = selector => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const state = {
  scan: null, origin: null, target: null, route: null, activeScan: null, routeWorker: null, routing: false,
  cameraStream: null, cameraMode: null, depthSupport: false, phonePoints: [], phoneFrameChanges: [],
  lastFrameSignature: null, selectedHeading: 0, routeProgress: 0, animationFrame: null, animationStart: 0,
  saveContext: null, saveOpener: null, depthFinishing: false, routeRequestId: 0
};
const elements = {
  scanFile: $('#scanFile'), depthScan: $('#depthScan'), depthStatus: $('#depthStatus'), phoneScan: $('#phoneScan'),
  capturePanel: $('#capturePanel'), captureMode: $('#captureMode'), captureTitle: $('#captureTitle'), captureDescription: $('#captureDescription'),
  closeCapture: $('#closeCapture'), captureStage: $('#captureStage'), cameraVideo: $('#cameraVideo'), cameraHint: $('#cameraHint'),
  phoneControls: $('#phoneControls'), checkpointHeading: $('#checkpointHeading'), phoneMessage: $('#phoneMessage'), phonePointCount: $('#phonePointCount'),
  distanceWalked: $('#distanceWalked'), addCheckpoint: $('#addCheckpoint'), captureStatus: $('#captureStatus'), saveSection: $('#saveSection'), finishSection: $('#finishSection'),
  saveConfirm: $('#saveConfirm'), saveHeading: $('#saveHeading'), saveMessage: $('#saveMessage'), saveContinue: $('#saveContinue'), saveFinish: $('#saveFinish'), saveCancel: $('#saveCancel'),
  depthHud: $('#depthHud'), depthProgress: $('#depthProgress'), xrOverlay: $('#xrOverlay'), xrStatus: $('#xrStatus'),
  mapSection: $('#mapSection'), mapTitle: $('#mapTitle'), mapMeta: $('#mapMeta'), mapStage: $('#mapStage'), mapSvg: $('#mapSvg'), mapEmpty: $('#mapEmpty'), saveMap: $('#saveMap'),
  xRange: $('#xRange'), yRange: $('#yRange'), zRange: $('#zRange'), limitsNote: $('#limitsNote'),
  startX: $('#startX'), startY: $('#startY'), startZ: $('#startZ'), targetX: $('#targetX'), targetY: $('#targetY'), targetZ: $('#targetZ'),
  startForm: $('#startForm'), destinationForm: $('#destinationForm'), startHelp: $('#startHelp'), zHelp: $('#zHelp'), routeButton: $('#routeButton'), routeOutput: $('#routeOutput'),
  routeProcessing: $('#routeProcessing'), processingStatus: $('#processingStatus'), processingProgress: $('#processingProgress'), processingCount: $('#processingCount'),
  distanceValue: $('#distanceValue'), heightValue: $('#heightValue'), routePreview: $('#routePreview'), previewReadout: $('#previewReadout'),
  playRoute: $('#playRoute'), restartRoute: $('#restartRoute'), routeProgress: $('#routeProgress')
};
function svgElement(name, attributes = {}) {
  const node = document.createElementNS(NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function cellKey(x, y) { return `${x},${y}`; }
function cellAt(x, y) {
  if (state.scan?.cellsByKey instanceof Map) return state.scan.cellsByKey.get(cellKey(x, y)) ?? null;
  return state.scan?.cells.find(cell => cell.x === x && cell.y === y) ?? null;
}
function absoluteCoordinate(cell) { return cell && state.scan ? coordinateForCell(state.scan, cell) : null; }

function scanAnchor() {
  const point = state.scan?.metadata?.startCell;
  return point ? cellAt(point.x, point.y) : null;
}

function mapCoordinate(cell) {
  const point = absoluteCoordinate(cell);
  if (!point) return null;
  const anchor = scanAnchor();
  if (!anchor) return point;
  const base = absoluteCoordinate(anchor);
  return { x: round2(point.x - base.x), y: round2(point.y - base.y), z: round2(point.z - base.z) };
}

function relativeCoordinate(cell) {
  if (!cell || !state.scan || !state.origin) return null;
  const point = absoluteCoordinate(cell), origin = absoluteCoordinate(state.origin);
  return { x: round2(point.x - origin.x), y: round2(point.y - origin.y), z: round2(point.z - origin.z) };
}

function round2(value) { return Math.round(value * 100) / 100; }
function formatCoordinate(cell) {
  const point = mapCoordinate(cell);
  return point ? `(${point.x.toFixed(1)}, ${point.y.toFixed(1)}, ${point.z.toFixed(1)}) m` : '—';
}

function showMessage(title, detail, error = false) {
  elements.routeOutput.replaceChildren();
  const heading = document.createElement('strong'); heading.textContent = title;
  const text = document.createElement('p'); text.textContent = detail;
  elements.routeOutput.append(heading, text);
  elements.routeOutput.classList.toggle('error', error);
}

function stopPlayback() {
  if (state.animationFrame !== null) cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  state.animationStart = 0;
  elements.playRoute.textContent = 'Play';
}

function clearRoute() {
  state.route = null;
  state.routeProgress = 0;
  elements.routeProcessing.hidden = true;
  elements.routePreview.hidden = true;
  elements.playRoute.disabled = true;
  elements.restartRoute.disabled = true;
  elements.routeProgress.disabled = true;
  elements.distanceValue.textContent = '—';
  elements.heightValue.textContent = '—';
  stopPlayback();
}

function computeBounds() {
  if (!state.scan?.cells.length) return null;
  const points = state.scan.cells.map(mapCoordinate);
  const axis = name => {
    const values = points.map(point => point[name]);
    return { min: Math.min(...values), max: Math.max(...values) };
  };
  return { x: axis('x'), y: axis('y'), z: axis('z') };
}

function updateBounds() {
  const bounds = computeBounds();
  if (!bounds) return;
  const format = range => `${range.min.toFixed(1)} to ${range.max.toFixed(1)} m`;
  elements.xRange.textContent = format(bounds.x);
  elements.yRange.textContent = format(bounds.y);
  if (state.scan.metadata?.elevationAvailable === false) {
    elements.zRange.textContent = 'Not measured';
    elements.limitsNote.textContent = 'This camera trail is 2D. Height is not measured.';
  } else {
    elements.zRange.textContent = format(bounds.z);
    elements.limitsNote.textContent = scanAnchor()
      ? 'Coordinates start at the first captured point.'
      : 'Use the same metres and X/Y/Z frame as the scan file.';
  }
}

function cellColor(z, minZ, maxZ) {
  const t = Math.max(0, Math.min(1, (z - minZ) / (maxZ - minZ || 1)));
  const start = [219, 229, 242], end = [192, 183, 229];
  return `rgb(${start.map((value, index) => Math.round(value + (end[index] - value) * t)).join(',')})`;
}

function pointOnRoute(progress, cellW, cellH) {
  const cells = state.route?.cells;
  if (!cells?.length) return null;
  const scaled = progress * Math.max(0, cells.length - 1);
  const index = Math.min(cells.length - 1, Math.floor(scaled));
  const next = Math.min(cells.length - 1, index + 1);
  const ratio = scaled - index;
  const x0 = cells[index].x * cellW + cellW / 2;
  const y0 = (state.scan.height - 1 - cells[index].y) * cellH + cellH / 2;
  const x1 = cells[next].x * cellW + cellW / 2;
  const y1 = (state.scan.height - 1 - cells[next].y) * cellH + cellH / 2;
  return { x: x0 + (x1 - x0) * ratio, y: y0 + (y1 - y0) * ratio };
}

function addMarker(cell, className, cellW, cellH) {
  elements.mapSvg.append(svgElement('circle', {
    cx: cell.x * cellW + cellW / 2,
    cy: (state.scan.height - 1 - cell.y) * cellH + cellH / 2,
    r: 7, class: className
  }));
}

function renderMap() {
  elements.mapSvg.replaceChildren();
  if (!state.scan) return;
  const width = 720, height = 480;
  const cellW = width / state.scan.width, cellH = height / state.scan.height;
  const zValues = state.scan.cells.map(cell => cell.z);
  const minZ = Math.min(...zValues), maxZ = Math.max(...zValues);
  elements.mapSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  elements.mapSvg.setAttribute('aria-label', `Mapped area with ${state.scan.cells.length} captured cells`);
  const layer = svgElement('g');
  for (const cell of state.scan.cells) {
    const square = svgElement('rect', {
      x: cell.x * cellW + 1, y: (state.scan.height - 1 - cell.y) * cellH + 1,
      width: Math.max(1, cellW - 2), height: Math.max(1, cellH - 2), rx: 3,
      fill: cell.blocked ? '#717783' : cell.walkable ? '#c6d4ef' : cellColor(cell.z, minZ, maxZ),
      class: `map-cell${cell.walkable ? ' cell-walkable' : ''}${cell.blocked ? ' cell-blocked' : ''}`,
      'aria-label': `Captured map cell ${formatCoordinate(cell)}${cell.blocked ? ', blocked' : ''}`
    });
    layer.append(square);
  }
  elements.mapSvg.append(layer);

  if (state.origin && state.target) {
    const ox = state.origin.x * cellW + cellW / 2;
    const oy = (state.scan.height - 1 - state.origin.y) * cellH + cellH / 2;
    const tx = state.target.x * cellW + cellW / 2;
    const ty = (state.scan.height - 1 - state.target.y) * cellH + cellH / 2;
    const refs = svgElement('g');
    refs.append(svgElement('path', { d: `M${ox} ${oy}H${tx}`, class: 'map-ref-line map-ref-x' }));
    refs.append(svgElement('path', { d: `M${tx} ${oy}V${ty}`, class: 'map-ref-line map-ref-y' }));
    refs.append(svgElement('circle', { cx: tx, cy: oy, r: 4, class: 'map-ref-corner' }));
    const point = relativeCoordinate(state.target);
    const xLabel = svgElement('text', { x: (ox + tx) / 2, y: oy + (ty < oy ? 16 : -8), class: 'map-ref-label map-ref-label-x', 'text-anchor': 'middle' });
    xLabel.textContent = `X ${point.x.toFixed(1)} m`;
    const yLabel = svgElement('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'map-ref-label map-ref-label-y', 'text-anchor': tx < ox ? 'end' : 'start' });
    yLabel.textContent = `Y ${point.y.toFixed(1)} m`;
    refs.append(xLabel, yLabel);
    elements.mapSvg.append(refs);
  }
  if (state.route?.cells.length > 1) {
    const path = state.route.cells.map((cell, index) => `${index ? 'L' : 'M'}${cell.x * cellW + cellW / 2} ${(state.scan.height - 1 - cell.y) * cellH + cellH / 2}`).join(' ');
    elements.mapSvg.append(svgElement('path', { d: path, class: 'map-route-line', 'aria-label': 'Suggested route' }));
    const cursor = pointOnRoute(state.routeProgress, cellW, cellH);
    if (cursor) {
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 12, class: 'route-cursor-halo' }));
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 5, class: 'route-cursor' }));
    }
  }
  if (state.origin) addMarker(state.origin, 'map-origin-dot', cellW, cellH);
  if (state.target) addMarker(state.target, 'map-target-dot', cellW, cellH);
  elements.mapEmpty.hidden = true;
  updateBounds();
}

function updateReadouts() {
  elements.startForm.disabled = !state.scan || state.routing;
  elements.destinationForm.disabled = !state.scan || state.routing;
  elements.routeButton.disabled = !state.scan || !state.origin || !state.target || state.routing;
  elements.routeButton.textContent = state.routing ? 'Finding your route…' : 'Create route animation →';
  if (state.scan?.metadata?.elevationAvailable === false) {
    elements.startZ.value = '0'; elements.targetZ.value = '0';
    elements.startZ.disabled = true; elements.targetZ.disabled = true;
    elements.startHelp.textContent = 'Your camera trail is flat. Height was not measured.';
    elements.zHelp.textContent = 'Height is not measured; this value stays at 0.';
  } else {
    elements.startZ.disabled = false; elements.targetZ.disabled = false;
    elements.startHelp.textContent = scanAnchor() ? 'This scan starts at 0, 0, 0.' : 'Enter your current location using the scan file’s coordinates.';
    elements.zHelp.textContent = 'Use the same scan coordinates shown in the map limits.';
  }
  updateBounds();
}

function cellForMapCoordinate(point) {
  const anchor = scanAnchor();
  if (anchor) return cellForRelativeCoordinate(state.scan, anchor, point);
  const x = Math.floor((point.x - state.scan.origin.x) / state.scan.cellSize);
  const y = Math.floor((point.y - state.scan.origin.y) / state.scan.cellSize);
  const cell = cellAt(x, y);
  if (!cell?.observed) return null;
  const mapped = absoluteCoordinate(cell);
  const verticalTolerance = Math.max(0.3, state.scan.cellSize);
  if (state.scan.metadata?.elevationAvailable !== false && Math.abs(mapped.z - point.z) > verticalTolerance) return null;
  return cell;
}

function readCoordinate(fields, label) {
  const raw = fields.map(field => field.value.trim());
  if (raw.some(value => value === '')) return { point: null, error: `Enter the ${label} X, Y and Z values.` };
  const values = raw.map(Number);
  if (!values.every(Number.isFinite)) return { point: null, error: `Use numbers for the ${label} coordinates.` };
  return { point: { x: values[0], y: values[1], z: values[2] }, error: null };
}

function pointInsideBounds(point, label, bounds) {
  const pad = state.scan.cellSize / 2;
  for (const [axis, name] of [['x', 'X'], ['y', 'Y']]) {
    if (point[axis] < bounds[axis].min - pad || point[axis] > bounds[axis].max + pad) {
      return `The ${label} ${name} coordinate is outside this map. Use ${bounds[axis].min.toFixed(1)} to ${bounds[axis].max.toFixed(1)} m.`;
    }
  }
  if (state.scan.metadata?.elevationAvailable !== false && (point.z < bounds.z.min - pad || point.z > bounds.z.max + pad)) {
    return `The ${label} height is outside this map. Use ${bounds.z.min.toFixed(1)} to ${bounds.z.max.toFixed(1)} m.`;
  }
  return null;
}

function resolveCoordinateInputs() {
  if (!state.scan) return { origin: null, target: null, error: 'Load or create a map first.' };
  const start = readCoordinate([elements.startX, elements.startY, elements.startZ], 'starting point');
  if (start.error) return { origin: null, target: null, error: start.error, field: 'start' };
  const destination = readCoordinate([elements.targetX, elements.targetY, elements.targetZ], 'destination');
  if (destination.error) return { origin: null, target: null, error: destination.error, field: 'destination' };
  const bounds = computeBounds();
  const startError = pointInsideBounds(start.point, 'starting point', bounds);
  if (startError) return { origin: null, target: null, error: startError, field: 'start' };
  const targetError = pointInsideBounds(destination.point, 'destination', bounds);
  if (targetError) return { origin: null, target: null, error: targetError, field: 'destination' };
  const origin = cellForMapCoordinate(start.point);
  if (!origin) return { origin: null, target: null, error: 'Your starting coordinates do not land on a captured map point. Check the map and adjust them.', field: 'start' };
  const target = cellForMapCoordinate(destination.point);
  if (!target) return { origin, target: null, error: 'That destination is inside the map limits, but no captured point is there. Choose a point on the map.', field: 'destination' };
  return { origin, target, error: null };
}

function onCoordinateInput() {
  clearRoute();
  const result = resolveCoordinateInputs();
  state.origin = result.origin;
  state.target = result.target;
  updateReadouts();
  if (result.error) {
    const complete = [elements.startX, elements.startY, elements.startZ, elements.targetX, elements.targetY, elements.targetZ].every(field => field.value.trim() !== '');
    showMessage(complete ? 'Check your coordinates' : 'Enter two points', complete ? result.error : 'First enter where you are now, then enter where you want to go.');
  } else {
    showMessage('Both points are on the map', 'Create the route animation when you are ready.');
  }
  renderMap();
}

function planRouteInWorker(scan, start, goal) {
  if (typeof Worker !== 'function') {
    return Promise.resolve().then(() => findShortestPath(scan, start, goal, { maxSlopeDeg: 35, allowUnconfirmed: true }));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./src/route-worker.js', import.meta.url), { type: 'module' });
    const requestId = ++state.routeRequestId;
    state.routeWorker = worker;
    state.pendingRoute = { resolve, reject, requestId };
    worker.addEventListener('message', event => {
      const data = event.data;
      if (data.requestId !== requestId) return;
      if (data.type === 'progress') {
        const { visited, total } = data.progress;
        elements.processingStatus.textContent = 'Searching for a connected route through the captured points…';
        elements.processingCount.textContent = `${visited.toLocaleString()} of ${total.toLocaleString()} mapped points checked`;
        elements.processingProgress.value = Math.min(95, Math.round(visited / Math.max(total, 1) * 100));
        return;
      }
      worker.terminate();
      state.routeWorker = null;
      state.pendingRoute = null;
      if (data.type === 'error') reject(new Error(data.error));
      else resolve(data.route);
    });
    worker.addEventListener('error', event => {
      worker.terminate();
      state.routeWorker = null;
      state.pendingRoute = null;
      reject(new Error(event.message || 'The route worker could not process this map.'));
    }, { once: true });
    const { cellsByKey, ...scanData } = scan;
    worker.postMessage({ scan: scanData, start, goal, requestId });
  });
}

async function calculateRoute() {
  const result = resolveCoordinateInputs();
  if (result.error) {
    state.origin = result.origin; state.target = result.target;
    updateReadouts();
    return showMessage('Check your coordinates', result.error, true);
  }
  if (result.origin.x === result.target.x && result.origin.y === result.target.y) return showMessage('You are already at this point', 'Choose a different destination.');
  state.origin = result.origin; state.target = result.target;
  state.routing = true;
  clearRoute();
  elements.routeProcessing.hidden = false;
  elements.processingStatus.textContent = 'Matching both locations to the mapped points…';
  elements.processingCount.textContent = `${state.scan.cells.length.toLocaleString()} mapped points ready`;
  elements.processingProgress.value = 0;
  updateReadouts();
  showMessage('Finding the route', 'Checking your coordinates against the captured map.');
  await new Promise(resolve => requestAnimationFrame(resolve));
  try {
    state.route = await planRouteInWorker(state.scan, state.origin, state.target);
    elements.processingProgress.value = 100;
    elements.routeProcessing.hidden = true;
    if (!state.route) {
      state.route = null;
      return showMessage('No connected route found', 'The start and destination are on the map, but captured points do not connect them. Try another coordinate pair.', true);
    }
    const cameraOnly = state.scan.metadata?.elevationAvailable === false;
    const detail = cameraOnly
      ? `${state.route.distanceMeters.toFixed(1)} m along the entered 2D trail. Height is not measured.`
      : `${state.route.distanceMeters.toFixed(1)} m across connected captured points.`;
    showMessage('Your route animation is ready', detail);
    elements.distanceValue.textContent = `${state.route.distanceMeters.toFixed(1)} m`;
    elements.heightValue.textContent = cameraOnly ? 'Not measured' : `${state.route.verticalChangeMeters > 0 ? '+' : ''}${state.route.verticalChangeMeters.toFixed(1)} m`;
    elements.routePreview.hidden = false;
    elements.playRoute.disabled = false;
    elements.restartRoute.disabled = false;
    elements.routeProgress.disabled = false;
    setProgress(0);
    updateReadouts(); renderMap();
    togglePlayback();
  } catch (error) {
    elements.routeProcessing.hidden = true;
    showMessage('Route processing failed', error.message, true);
  } finally {
    state.routing = false;
    updateReadouts();
  }
}

function setProgress(progress) {
  state.routeProgress = Math.max(0, Math.min(1, progress));
  elements.routeProgress.value = String(Math.round(state.routeProgress * 1000));
  elements.previewReadout.textContent = `${Math.round(state.routeProgress * 100)}%`;
  renderMap();
}

function playbackDuration() { return Math.min(18_000, Math.max(5_000, (state.route?.distanceMeters ?? 2) * 2_200)); }

function animateRoute(timestamp) {
  if (!state.route) return stopPlayback();
  const progress = Math.min(1, (timestamp - state.animationStart) / playbackDuration());
  state.routeProgress = progress;
  elements.routeProgress.value = String(Math.round(progress * 1000));
  elements.previewReadout.textContent = `${Math.round(progress * 100)}%`;
  renderMap();
  if (progress >= 1) return stopPlayback();
  state.animationFrame = requestAnimationFrame(animateRoute);
}

function togglePlayback() {
  if (!state.route) return;
  if (state.animationFrame !== null) return stopPlayback();
  if (state.routeProgress >= 1) setProgress(0);
  elements.playRoute.textContent = 'Pause';
  state.animationStart = performance.now() - state.routeProgress * playbackDuration();
  state.animationFrame = requestAnimationFrame(animateRoute);
}

function restartPlayback() { stopPlayback(); setProgress(0); }

function setScanStatus(message) { elements.captureStatus.textContent = message; }

function initScrollExperience() {
  document.documentElement.classList.add('js');
  const progress = document.querySelector('#scrollProgressBar');
  const updateProgress = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.transform = `scaleX(${scrollable > 0 ? window.scrollY / scrollable : 1})`;
  };
  window.addEventListener('scroll', updateProgress, { passive: true });
  window.addEventListener('resize', updateProgress);
  updateProgress();

  const sections = document.querySelectorAll('.scroll-reveal');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
    sections.forEach(section => section.classList.add('is-visible'));
    return;
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.16, rootMargin: '0px 0px -40px 0px' });
  sections.forEach(section => observer.observe(section));
}

function showCapture(mode) {
  state.cameraMode = mode;
  elements.capturePanel.hidden = false;
  elements.mapSection.hidden = true;
  elements.captureMode.textContent = mode === 'depth' ? 'LIVE DEPTH SCAN' : 'REGULAR CAMERA TRAIL';
  elements.captureTitle.textContent = mode === 'depth' ? 'Scan this area' : 'Walk and mark your trail';
  elements.captureDescription.textContent = mode === 'depth'
    ? 'Move slowly. Save a small section or finish when you are done.'
    : 'Face the direction you will call Forward. Walk a straight segment, choose its direction from the start, then enter its distance.';
  elements.phoneControls.hidden = mode !== 'phone';
  elements.depthHud.hidden = mode !== 'depth';
  elements.xrOverlay.hidden = true;
  elements.capturePanel.classList.toggle('depth-active', mode === 'depth');
  elements.saveSection.disabled = true;
  elements.finishSection.disabled = true;
  document.querySelector('#mapper').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function anchorDepthScanToStart(scan) {
  if (!scan.cells.length) return scan;
  let nearest = scan.cells[0];
  let nearestDistance = Infinity;
  for (const cell of scan.cells) {
    const point = coordinateForCell(scan, cell);
    const distance = point.x ** 2 + point.y ** 2 + point.z ** 2;
    if (distance < nearestDistance) { nearest = cell; nearestDistance = distance; }
  }
  scan.metadata.startCell = { x: nearest.x, y: nearest.y };
  scan.metadata.coordinateReference = 'nearest-captured-point-to-scan-start';
  return scan;
}

function loadScan(rawScan, title = 'Your area is mapped', saveAfterLoad = false) {
  stopCamera();
  state.activeScan = null;
  state.scan = validateScan(rawScan);
  state.scan.cellsByKey = new Map(state.scan.cells.map(cell => [cellKey(cell.x, cell.y), cell]));
  state.origin = null; state.target = null;
  clearRoute();
  elements.capturePanel.hidden = true;
  elements.mapSection.hidden = false;
  elements.mapEmpty.hidden = false;
  elements.mapTitle.textContent = title;
  const phoneTrail = state.scan.metadata?.elevationAvailable === false;
  const partialLabel = state.scan.metadata?.partial ? ' · partial section' : '';
  elements.mapMeta.textContent = phoneTrail
    ? `${state.scan.metadata?.checkpointCount ?? 1} camera checkpoints · 2D trail · height not measured${partialLabel}. Enter where you are, then where you want to go.`
    : `${state.scan.width} × ${state.scan.height} map cells · ${state.scan.cellSize} m resolution${partialLabel}. Enter where you are, then where you want to go.`;
  elements.saveMap.disabled = false;
  for (const field of [elements.startX, elements.startY, elements.startZ, elements.targetX, elements.targetY, elements.targetZ]) field.value = '';
  state.origin = scanAnchor();
  if (state.origin) {
    elements.startX.value = '0'; elements.startY.value = '0'; elements.startZ.value = '0';
  }
  if (phoneTrail) { elements.startZ.value = '0'; elements.targetZ.value = '0'; }
  updateReadouts();
  showMessage('Map ready', phoneTrail
    ? `Your 2D trail is ready. Enter the destination; height is not measured.${state.scan.metadata?.partial ? ' This is a saved partial section.' : ''}`
    : `Enter your starting coordinates, then the destination. Use the map limits shown below.${state.scan.metadata?.partial ? ' This is a saved partial section.' : ''}`);
  renderMap();
  if (saveAfterLoad) void saveScanFile(state.scan, 'coordinate-map.json');
  elements.mapSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function stopCamera() {
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.cameraStream = null;
  if (elements.cameraVideo) elements.cameraVideo.srcObject = null;
}

async function saveScanFile(scan, filename = 'coordinate-map.json') {
  const { cellsByKey, ...serializable } = scan;
  const payload = JSON.stringify(serializable, null, 2);
  try {
    const file = new File([payload], filename, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] }) && navigator.share) {
      await navigator.share({ files: [file], title: 'Save Coordinate map' });
      return true;
    }
  } catch (error) {
    if (error?.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.rel = 'noopener';
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

async function importScan(file) {
  if (!file) return;
  const filename = file.name.toLowerCase();
  if (/\.(mp4|mov|mkv|avi|webm|jpg|jpeg|png|tif|tiff|heic|bag|db3|laz)$/.test(filename)) {
    if (filename.endsWith('.laz')) throw new Error('Compressed LAZ is not supported yet. Export the point cloud as uncompressed LAS or PLY.');
    throw new Error('This photo/video capture format does not have a reader yet. A depth import needs depth values, camera calibration, depth units, timestamps, and camera poses. Export this scan as a supported LAS/PLY point cloud or send the camera model and one sample file to add its reader.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a supported scan smaller than 10 MB.');
  if (state.routing) throw new Error('Wait for the current route calculation to finish before opening another scan.');
  if (state.activeScan || state.cameraStream) throw new Error('Finish or save the camera scan before opening another map.');
  let scan;
  if (file.name.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(await file.text());
    if (data?.schema === 'fieldnote.scan.v1') {
      loadScan(data, 'Saved map');
      return;
    }
    const sourcePoints = Array.isArray(data) ? data : data?.points;
    if (!Array.isArray(sourcePoints)) throw new Error('JSON must be a Coordinate map or contain a points array.');
    const points = sourcePoints.map(point => Array.isArray(point)
      ? { x: Number(point[0]), y: Number(point[1]), z: Number(point[2]) }
      : { x: Number(point.x), y: Number(point.y), z: Number(point.z) });
    scan = scanPointsToGrid(points, 0.5, { allowPartial: true });
  } else if (/\.(ply|las)$/i.test(file.name)) {
    const buffer = await file.arrayBuffer();
    const prefix = file.name.toLowerCase().endsWith('.ply')
      ? new TextDecoder().decode(buffer.slice(0, Math.min(buffer.byteLength, 4_096)))
      : '';
    const points = /format\s+ascii\s+1\.0/.test(prefix)
      ? parsePointCloud(new TextDecoder().decode(buffer), file.name)
      : parsePointCloudBuffer(buffer, file.name);
    scan = scanPointsToGrid(points, 0.5, { allowPartial: true });
  } else {
    if (!/\.(xyz|csv|txt)$/i.test(file.name)) throw new Error('Unsupported scan file. Choose Coordinate JSON, uncompressed LAS, ASCII/binary PLY, XYZ, CSV, or TXT.');
    scan = scanPointsToGrid(parsePointCloud(await file.text(), file.name), 0.5, { allowPartial: true });
  }
  scan.metadata.source = 'imported-point-cloud';
  scan.metadata.partial = false;
  loadScan(scan, 'Imported point map');
}

function openSaveConfirm(context) {
  state.saveContext = context;
  state.saveOpener = document.activeElement;
  const ready = context === 'ready';
  elements.saveHeading.textContent = ready ? 'Save this map?' : 'Have you finished this area?';
  elements.saveMessage.textContent = ready
    ? 'Save the processed map to your device or share it with another app.'
    : 'You can save this small section and keep scanning, or finish now to process the full map.';
  elements.saveContinue.hidden = ready;
  elements.saveFinish.textContent = ready ? 'Save map file' : 'Yes, finish & save map';
  elements.saveConfirm.hidden = false;
  elements.saveFinish.focus();
}

function closeSaveConfirm() {
  elements.saveConfirm.hidden = true;
  state.saveContext = null;
  state.saveOpener?.focus?.();
}

function makePhoneScan(partial = false) {
  const scan = createCameraTraceScan(state.phonePoints, { cellSize: 0.5, frameChanges: state.phoneFrameChanges });
  scan.metadata.partial = partial;
  return scan;
}

async function saveAndContinue() {
  try {
    const scan = state.saveContext === 'phone'
      ? makePhoneScan(true)
      : scanPointsToGrid(state.activeScan?.snapshot().points ?? [], 0.5, { allowPartial: true });
    if (state.saveContext === 'depth') anchorDepthScanToStart(scan);
    if (state.saveContext === 'depth') scan.metadata.depthViews = state.activeScan.snapshot().depthFrames;
    const saved = await saveScanFile(scan, `coordinate-section-${Date.now()}.json`);
    if (saved) setScanStatus('Section saved. Keep scanning whenever you are ready.');
    else setScanStatus('Save cancelled. Your current scan is still open.');
    closeSaveConfirm();
  } catch (error) {
    setScanStatus(error.message);
    elements.saveMessage.textContent = error.message;
  }
}

async function finishAndSave() {
  const context = state.saveContext;
  try {
    if (context === 'ready') {
      const saved = await saveScanFile(state.scan);
      if (saved) showMessage('Map saved', 'Your scan file is ready to keep or share.');
      closeSaveConfirm();
      return;
    }
    let scan;
    if (context === 'phone') {
      scan = makePhoneScan(false);
      stopCamera();
    } else if (context === 'depth') {
      state.depthFinishing = true;
      try {
        const result = await state.activeScan.stop();
        scan = anchorDepthScanToStart(scanPointsToGrid(result.points, 0.5, { allowPartial: true }));
        scan.metadata.depthViews = result.depthFrames;
        scan.metadata.partial = false;
      } finally {
        state.activeScan = null;
        state.depthFinishing = false;
      }
    }
    closeSaveConfirm();
    loadScan(scan, 'Your area is mapped');
    const saved = await saveScanFile(scan);
    if (saved) showMessage('Map processed and saved', 'Enter your starting coordinates, then enter the destination.');
  } catch (error) {
    setScanStatus(error.message);
    if (!elements.saveConfirm.hidden) elements.saveMessage.textContent = error.message;
    if (!state.activeScan && !state.cameraStream && state.scan) elements.mapSection.hidden = false;
    if (!elements.mapSection.hidden) showMessage('Could not save this map', error.message, true);
    if (context === 'depth' && !state.activeScan) {
      elements.capturePanel.classList.remove('depth-active');
      elements.xrOverlay.hidden = true;
      elements.saveSection.disabled = true;
      elements.finishSection.disabled = true;
    }
  }
}

async function startDepthScan() {
  if (state.routing) return;
  showCapture('depth');
  elements.capturePanel.classList.add('depth-active');
  elements.xrOverlay.hidden = false;
  setScanStatus('Requesting depth camera access…');
  try {
    const active = await beginDepthScan({
      overlayRoot: elements.capturePanel,
      onStatus: message => {
        elements.depthProgress.textContent = message;
        elements.xrStatus.textContent = message;
        elements.saveSection.disabled = !(state.activeScan?.pointCount > 0);
        elements.finishSection.disabled = !(state.activeScan?.pointCount > 0);
      }
    });
    state.activeScan = active;
    elements.saveSection.disabled = active.pointCount === 0;
    elements.finishSection.disabled = active.pointCount === 0;
    setScanStatus('Depth scan running. You can save a section or finish at any time.');
    active.finished.then(result => {
      if (state.depthFinishing) return;
      if (state.activeScan !== active) return;
      state.activeScan = null;
      try {
        const scan = anchorDepthScanToStart(scanPointsToGrid(result.points, 0.5, { allowPartial: true }));
        scan.metadata.depthViews = result.depthFrames;
        loadScan(scan, 'Your area is mapped');
      } catch (error) { setScanStatus(error.message); elements.capturePanel.hidden = false; }
    });
  } catch (error) {
    elements.xrOverlay.hidden = true;
    elements.capturePanel.classList.remove('depth-active');
    elements.capturePanel.hidden = true;
    elements.mapSection.hidden = !state.scan;
    const result = await detectDepthSupport();
    state.depthSupport = result.supported;
    elements.depthScan.disabled = !result.supported;
    elements.depthStatus.textContent = error.message;
    if (/depth/i.test(error.message)) elements.depthStatus.textContent += ' Try the regular-camera trail option below.';
  }
}

function selectedHeading() {
  return state.selectedHeading;
}

async function waitForVideoFrame() {
  if (elements.cameraVideo.readyState >= 2) return;
  await new Promise(resolve => {
    const done = () => resolve();
    elements.cameraVideo.addEventListener('loadeddata', done, { once: true });
    setTimeout(done, 1_500);
  });
}

async function startPhoneScan() {
  try {
    if (state.routing) throw new Error('Wait for the route calculation to finish before starting another scan.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open the camera. Open the site over HTTPS in a supported browser.');
    showCapture('phone');
    setScanStatus('Requesting camera access…');
    state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    elements.cameraVideo.srcObject = state.cameraStream;
    await elements.cameraVideo.play().catch(() => {});
    await waitForVideoFrame();
    state.phonePoints = [{ x: 0, y: 0 }];
    state.phoneFrameChanges = [];
    state.lastFrameSignature = captureLumaSignature(elements.cameraVideo);
    elements.checkpointHeading.textContent = 'Starting point saved';
    elements.phoneMessage.textContent = 'Walk a measured section, then add a checkpoint at the next turn.';
    elements.phonePointCount.textContent = '1 checkpoint · start is (0, 0)';
    elements.saveSection.disabled = false;
    elements.finishSection.disabled = false;
    elements.addCheckpoint.disabled = false;
    setScanStatus('Camera is on. Add checkpoints as you walk the route.');
  } catch (error) {
    stopCamera();
    elements.capturePanel.hidden = true;
    elements.mapSection.hidden = !state.scan;
    elements.phoneScan.focus();
    elements.depthStatus.textContent = error.message;
  }
}

function addPhoneCheckpoint() {
  const distance = Number(elements.distanceWalked.value);
  try {
    const point = nextCheckpoint(state.phonePoints.at(-1), distance, selectedHeading());
    const signature = captureLumaSignature(elements.cameraVideo);
    const change = frameDifference(state.lastFrameSignature, signature);
    state.phonePoints.push(point);
    if (change !== null) state.phoneFrameChanges.push(change);
    state.lastFrameSignature = signature;
    elements.distanceWalked.value = '';
    elements.checkpointHeading.textContent = change !== null && change < 0.012 ? 'Point added · view changed very little' : 'Checkpoint added';
    elements.phoneMessage.textContent = change !== null && change < 0.012
      ? 'The camera view looks similar. Check that you moved to the new point; distance still comes from your entry.'
      : 'This segment is marked as walked. Keep scanning or save a section.';
    elements.phonePointCount.textContent = `${state.phonePoints.length} checkpoints · ${state.phoneFrameChanges.length} view checks`;
    setScanStatus('Walk another section, add a checkpoint, or save this part.');
  } catch (error) {
    elements.phoneMessage.textContent = error.message;
  }
}

function closeCapture() {
  if (state.cameraMode === 'depth' && state.activeScan) {
    openSaveConfirm('depth');
  } else if (state.cameraMode === 'phone' && state.phonePoints.length) {
    openSaveConfirm('phone');
  } else {
    stopCamera();
    elements.capturePanel.hidden = true;
    elements.mapSection.hidden = !state.scan;
  }
}

async function checkDevice() {
  const result = await detectDepthSupport();
  state.depthSupport = result.supported;
  if (result.supported) {
    elements.depthScan.disabled = false;
    elements.depthScan.innerHTML = 'Start live depth scan <span aria-hidden="true">↗</span>';
    elements.depthStatus.textContent = 'This browser can request AR. It will check for a depth stream when you start.';
  } else {
    elements.depthScan.disabled = true;
    elements.depthScan.textContent = 'Depth scan unavailable here';
    elements.depthStatus.textContent = `${result.message} A connected camera may provide video without depth or camera tracking. Use a compatible sensor/runtime or import a supported point-cloud map.`;
  }
  elements.phoneScan.disabled = !navigator.mediaDevices?.getUserMedia;
  if (elements.phoneScan.disabled) elements.phoneScan.textContent = 'Camera unavailable in this browser';
}

document.querySelectorAll('.direction-button').forEach(button => button.addEventListener('click', () => {
  state.selectedHeading = Number(button.dataset.heading);
  document.querySelectorAll('.direction-button').forEach(option => {
    const selected = option === button;
    option.classList.toggle('active', selected);
    option.setAttribute('aria-pressed', String(selected));
  });
}));

elements.phoneScan.addEventListener('click', startPhoneScan);
elements.depthScan.addEventListener('click', startDepthScan);
elements.scanFile.addEventListener('change', async event => {
  try { await importScan(event.target.files?.[0]); }
  catch (error) { elements.depthStatus.textContent = error.message || 'This scan file could not be read.'; }
  event.target.value = '';
});
elements.addCheckpoint.addEventListener('click', addPhoneCheckpoint);
elements.saveSection.addEventListener('click', () => openSaveConfirm(state.cameraMode));
elements.finishSection.addEventListener('click', () => openSaveConfirm(state.cameraMode));
elements.closeCapture.addEventListener('click', closeCapture);
elements.saveContinue.addEventListener('click', saveAndContinue);
elements.saveFinish.addEventListener('click', finishAndSave);
elements.saveCancel.addEventListener('click', closeSaveConfirm);
elements.saveMap.addEventListener('click', () => openSaveConfirm('ready'));
elements.routeButton.addEventListener('click', calculateRoute);
elements.playRoute.addEventListener('click', togglePlayback);
elements.restartRoute.addEventListener('click', restartPlayback);
elements.routeProgress.addEventListener('input', event => {
  stopPlayback();
  setProgress(Number(event.target.value) / 1_000);
});
for (const input of [elements.startX, elements.startY, elements.startZ, elements.targetX, elements.targetY, elements.targetZ]) input.addEventListener('input', onCoordinateInput);
window.addEventListener('pagehide', () => {
  stopCamera();
  state.activeScan?.stop();
  state.routeWorker?.terminate();
  stopPlayback();
});

initScrollExperience();
initHeroEffects();
checkDevice();
