import { cellForRelativeCoordinate, coordinateForCell, findShortestPath, validateScan } from './src/planner.js';
import { detectDepthSupport, scanPointsToGrid, startDepthScan as beginDepthScan } from './src/scanner.js';
import { captureLumaSignature, createCameraTraceScan, frameDifference, nextCheckpoint } from './src/phone-scan.js';
import { parsePointCloud } from './src/point-cloud.js';

const $ = selector => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const state = {
  scan: null, origin: null, target: null, route: null, mode: 'walkable', activeScan: null,
  cameraStream: null, cameraMode: null, depthSupport: false, phonePoints: [], phoneFrameChanges: [],
  lastFrameSignature: null, selectedHeading: 0, routeProgress: 0, animationFrame: null, animationStart: 0,
  saveContext: null, saveOpener: null, depthFinishing: false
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
  xRange: $('#xRange'), yRange: $('#yRange'), zRange: $('#zRange'), limitsNote: $('#limitsNote'), toolHint: $('#toolHint'),
  originReadout: $('#originReadout'), targetReadout: $('#targetReadout'), targetX: $('#targetX'), targetY: $('#targetY'), targetZ: $('#targetZ'),
  destinationForm: $('#destinationForm'), zHelp: $('#zHelp'), routeButton: $('#routeButton'), routeOutput: $('#routeOutput'),
  distanceValue: $('#distanceValue'), heightValue: $('#heightValue'), routePreview: $('#routePreview'), previewReadout: $('#previewReadout'),
  playRoute: $('#playRoute'), restartRoute: $('#restartRoute'), routeProgress: $('#routeProgress')
};
const toolHints = {
  origin: 'Tap the cell where you want your route to begin. It becomes (0, 0, 0).',
  walkable: 'Tap only places you have checked and know can be walked.',
  blocked: 'Tap a mapped place that should be excluded from routes.'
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

function relativeCoordinate(cell) {
  if (!cell || !state.scan || !state.origin) return null;
  const point = absoluteCoordinate(cell), origin = absoluteCoordinate(state.origin);
  return { x: round2(point.x - origin.x), y: round2(point.y - origin.y), z: round2(point.z - origin.z) };
}

function round2(value) { return Math.round(value * 100) / 100; }
function formatCoordinate(cell) {
  const point = relativeCoordinate(cell);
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
  elements.routePreview.hidden = true;
  elements.playRoute.disabled = true;
  elements.restartRoute.disabled = true;
  elements.routeProgress.disabled = true;
  elements.distanceValue.textContent = '—';
  elements.heightValue.textContent = '—';
  stopPlayback();
}

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.tool-button').forEach(button => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = !state.scan;
  });
  elements.toolHint.textContent = toolHints[mode];
}

function computeBounds() {
  if (!state.scan?.cells.length) return null;
  const points = state.scan.cells.map(cell => state.origin ? relativeCoordinate(cell) : absoluteCoordinate(cell));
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
    elements.limitsNote.textContent = 'Camera-trail mode is 2D. Height is not measured.';
  } else {
    elements.zRange.textContent = format(bounds.z);
    elements.limitsNote.textContent = state.origin ? 'These limits are measured from your selected start.' : 'Choose a start point to reset the limits around you.';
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
  elements.mapSvg.setAttribute('aria-label', `Mapped trail with ${state.scan.cells.length} cells`);
  const layer = svgElement('g');
  for (const cell of state.scan.cells) {
    const square = svgElement('rect', {
      x: cell.x * cellW + 1, y: (state.scan.height - 1 - cell.y) * cellH + 1,
      width: Math.max(1, cellW - 2), height: Math.max(1, cellH - 2), rx: 3,
      fill: cell.blocked ? '#717783' : cell.walkable ? '#c6d4ef' : cellColor(cell.z, minZ, maxZ),
      class: `map-cell${cell.walkable ? ' cell-walkable' : ''}${cell.blocked ? ' cell-blocked' : ''}`,
      tabindex: '0', role: 'button',
      'aria-label': `Mapped cell ${formatCoordinate(cell)}${cell.walkable ? ', confirmed walkable' : ', not confirmed walkable'}`
    });
    square.addEventListener('click', () => selectCell(cell));
    square.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectCell(cell); }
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
    xLabel.textContent = `Sideways ${point.x.toFixed(1)} m`;
    const yLabel = svgElement('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'map-ref-label map-ref-label-y', 'text-anchor': tx < ox ? 'end' : 'start' });
    yLabel.textContent = `Forward ${point.y.toFixed(1)} m`;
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

function updateReadouts({ syncInputs = true } = {}) {
  elements.originReadout.textContent = state.origin ? 'Your start · (0, 0, 0)' : 'Choose a point';
  const targetPoint = state.target ? relativeCoordinate(state.target) : null;
  elements.targetReadout.textContent = targetPoint
    ? `(${targetPoint.x.toFixed(1)}, ${targetPoint.y.toFixed(1)}, ${targetPoint.z.toFixed(1)}) m`
    : 'Enter coordinates';
  elements.destinationForm.disabled = !state.scan || !state.origin;
  elements.routeButton.disabled = !state.scan || !state.origin || !state.target;
  document.querySelectorAll('.tool-button').forEach(button => { button.disabled = !state.scan; });
  if (state.target && syncInputs) {
    const point = relativeCoordinate(state.target);
    elements.targetX.value = String(point.x);
    elements.targetY.value = String(point.y);
    elements.targetZ.value = String(point.z);
  }
  if (state.scan?.metadata?.elevationAvailable === false) {
    elements.targetZ.value = '0';
    elements.targetZ.disabled = true;
    elements.zHelp.textContent = 'This phone-camera trail is flat; height was not measured.';
  } else {
    elements.targetZ.disabled = false;
    elements.zHelp.textContent = 'Coordinates are relative to the start you selected.';
  }
  updateBounds();
}

function selectCell(cell) {
  if (!state.scan) return;
  clearRoute();
  if (state.mode === 'origin') {
    if (!cell.walkable || cell.blocked) return showMessage('Choose a confirmed start', 'Mark this point as walked or confirm it first.', true);
    state.origin = cell;
    state.target = null;
    elements.targetX.value = ''; elements.targetY.value = ''; elements.targetZ.value = '';
    showMessage('Start point set', 'This point is now zero. The other values are measured from here.');
  } else if (state.mode === 'walkable') {
    cell.walkable = true; cell.blocked = false;
    showMessage('Path confirmed', 'Only mapped places you confirm can be used for a route.');
  } else if (state.mode === 'blocked') {
    cell.walkable = false; cell.blocked = true;
    showMessage('Place marked blocked', 'The route will avoid this place.');
  }
  updateReadouts();
  renderMap();
}

function resolveCoordinateInputs() {
  if (!state.scan || !state.origin) return { target: null, error: 'Set a start point first.' };
  const raw = [elements.targetX.value, elements.targetY.value, elements.targetZ.value];
  if (raw.some(value => value.trim() === '')) return { target: null, error: 'Enter all available destination coordinates.' };
  const [x, y, z] = raw.map(Number);
  if (![x, y, z].every(Number.isFinite)) return { target: null, error: 'Enter valid numbers for the destination.' };
  const bounds = computeBounds();
  const pad = state.scan.cellSize / 2;
  if (x < bounds.x.min - pad || x > bounds.x.max + pad || y < bounds.y.min - pad || y > bounds.y.max + pad) {
    return { target: null, error: `Outside this map. Sideways range is ${bounds.x.min.toFixed(1)} to ${bounds.x.max.toFixed(1)} m; forward range is ${bounds.y.min.toFixed(1)} to ${bounds.y.max.toFixed(1)} m.` };
  }
  if (state.scan.metadata?.elevationAvailable !== false && (z < bounds.z.min - pad || z > bounds.z.max + pad)) {
    return { target: null, error: `Outside the mapped height. Height range is ${bounds.z.min.toFixed(1)} to ${bounds.z.max.toFixed(1)} m.` };
  }
  const target = cellForRelativeCoordinate(state.scan, state.origin, { x, y, z });
  if (!target) return { target: null, error: 'There is no measured map point at those coordinates. Choose a mapped point or adjust the values.' };
  return { target, error: null };
}

function onCoordinateInput() {
  clearRoute();
  const result = resolveCoordinateInputs();
  state.target = result.target;
  updateReadouts({ syncInputs: false });
  if (result.error && elements.targetX.value && elements.targetY.value) showMessage('Check this destination', result.error, true);
  else showMessage(state.target ? 'Destination found' : 'Enter a destination', state.target ? 'This point is inside the mapped area.' : 'Enter a point inside the shown map limits.');
  renderMap();
}

function calculateRoute() {
  const result = resolveCoordinateInputs();
  if (result.error) { state.target = null; updateReadouts({ syncInputs: false }); return showMessage('Check this destination', result.error, true); }
  state.target = result.target;
  if (state.target.x === state.origin.x && state.target.y === state.origin.y) return showMessage('You are already at this point', 'Choose a destination different from your start.');
  try {
    state.route = findShortestPath(state.scan, state.origin, state.target, { maxSlopeDeg: 35 });
    if (!state.route) return showMessage('No route through the confirmed map', 'Confirm connected walkable cells or choose a different destination.', true);
    state.routeProgress = 0;
    const cameraOnly = state.scan.metadata?.elevationAvailable === false;
    showMessage('Route ready', cameraOnly
      ? `About ${state.route.distanceMeters.toFixed(1)} m along your measured 2D trail. Height is unknown.`
      : `About ${state.route.distanceMeters.toFixed(1)} m through mapped, confirmed cells.`);
    elements.distanceValue.textContent = `${state.route.distanceMeters.toFixed(1)} m`;
    elements.heightValue.textContent = cameraOnly ? 'Not measured' : `${state.route.verticalChangeMeters > 0 ? '+' : ''}${state.route.verticalChangeMeters.toFixed(1)} m`;
    elements.routePreview.hidden = false;
    elements.playRoute.disabled = false;
    elements.restartRoute.disabled = false;
    elements.routeProgress.disabled = false;
    setProgress(0);
    updateReadouts(); renderMap();
  } catch (error) { showMessage('Route unavailable', error.message, true); }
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

function showCapture(mode) {
  state.cameraMode = mode;
  elements.capturePanel.hidden = false;
  elements.mapSection.hidden = true;
  elements.captureMode.textContent = mode === 'depth' ? 'LIVE DEPTH SCAN' : 'PHONE CAMERA TRAIL';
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
    ? `${state.scan.metadata?.checkpointCount ?? 1} camera checkpoints · 2D trail · height not measured${partialLabel}`
    : `${state.scan.width} × ${state.scan.height} map cells · ${state.scan.cellSize} m resolution${partialLabel}`;
  elements.saveMap.disabled = false;
  elements.targetX.value = ''; elements.targetY.value = ''; elements.targetZ.value = phoneTrail ? '0' : '';
  elements.targetZ.disabled = phoneTrail;
  if (phoneTrail && state.scan.metadata?.startCell) {
    state.origin = cellAt(state.scan.metadata.startCell.x, state.scan.metadata.startCell.y);
    state.mode = 'origin';
  } else {
    state.mode = 'walkable';
  }
  setMode(state.mode);
  updateReadouts({ syncInputs: false });
  showMessage('Map ready', phoneTrail
    ? `This is a user-measured 2D trail from your checkpoints. It does not contain terrain height.${state.scan.metadata?.partial ? ' It is a saved partial section.' : ''}`
    : `Confirm mapped places you know are walkable, then choose your start and destination.${state.scan.metadata?.partial ? ' This is a saved partial section.' : ''}`);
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
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a map or point-cloud file smaller than 10 MB.');
  if (state.activeScan || state.cameraStream) throw new Error('Finish or save the camera scan before opening another map.');
  const text = await file.text();
  let scan;
  if (file.name.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(text);
    if (data?.schema === 'fieldnote.scan.v1') {
      loadScan(data, 'Saved depth scan');
      return;
    }
    const sourcePoints = Array.isArray(data) ? data : data?.points;
    if (!Array.isArray(sourcePoints)) throw new Error('JSON must be a Coordinate map or contain a points array.');
    const points = sourcePoints.map(point => Array.isArray(point)
      ? { x: Number(point[0]), y: Number(point[1]), z: Number(point[2]) }
      : { x: Number(point.x), y: Number(point.y), z: Number(point.z) });
    scan = scanPointsToGrid(points, 0.5, { allowPartial: true });
  } else {
    scan = scanPointsToGrid(parsePointCloud(text, file.name), 0.5, { allowPartial: true });
  }
  scan.metadata.source = 'imported-point-cloud';
  scan.metadata.partial = false;
  loadScan(scan, 'Imported depth map');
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
        scan = scanPointsToGrid(result.points, 0.5, { allowPartial: true });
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
    if (saved) showMessage('Map processed and saved', 'Coordinate limits are ready. Choose your start and set a destination.');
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
        const scan = scanPointsToGrid(result.points, 0.5, { allowPartial: true });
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
    if (/depth/i.test(error.message)) elements.depthStatus.textContent += ' Try the phone-camera trail option below.';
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
    elements.depthStatus.textContent = 'This browser can start AR. It will confirm depth sensing after you tap.';
  } else {
    elements.depthScan.disabled = true;
    elements.depthScan.textContent = 'Depth scan unavailable here';
    elements.depthStatus.textContent = /iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? 'Safari cannot pass iPhone LiDAR into a website. Choose a saved depth map or use the phone-camera trail.'
      : `${result.message} Choose a saved depth map or use the phone-camera trail.`;
  }
  elements.phoneScan.disabled = !navigator.mediaDevices?.getUserMedia;
  if (elements.phoneScan.disabled) elements.phoneScan.textContent = 'Camera unavailable in this browser';
}

document.querySelectorAll('.tool-button').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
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
for (const input of [elements.targetX, elements.targetY, elements.targetZ]) input.addEventListener('input', onCoordinateInput);
window.addEventListener('pagehide', () => {
  stopCamera();
  state.activeScan?.stop();
  stopPlayback();
});

setMode('walkable');
checkDevice();
