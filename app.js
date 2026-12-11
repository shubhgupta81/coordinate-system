import { cellForRelativeCoordinate, coordinateForCell, findShortestPath, validateScan } from './src/planner.js';
import { detectDepthSupport, scanPointsToGrid, startDepthScan } from './src/scanner.js';

const $ = selector => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const state = {
  scan: null, origin: null, target: null, route: null, mode: 'walkable', activeScan: null,
  cameraStream: null, depthSupport: false, routeProgress: 0, animationFrame: null, animationStart: 0
};
const elements = {
  scanButton: $('#scanButton'), scanStatus: $('#scanStatus'), sensorTitle: $('#sensorTitle'), sensorDescription: $('#sensorDescription'),
  sessionLabel: $('#sessionLabel'), mapTitle: $('#mapTitle'), mapMeta: $('#mapMeta'), mapStage: $('#mapStage'), mapSvg: $('#mapSvg'),
  emptyState: $('#emptyState'), cameraPanel: $('#cameraPanel'), cameraPreview: $('#cameraPreview'), closeCamera: $('#closeCamera'),
  routeButton: $('#routeButton'), routeOutput: $('#routeOutput'), originReadout: $('#originReadout'), targetReadout: $('#targetReadout'),
  targetX: $('#targetX'), targetY: $('#targetY'), targetZ: $('#targetZ'), coordinateInputs: $('#coordinateInputs'), toolHint: $('#toolHint'),
  exportButton: $('#exportScan'), distanceValue: $('#distanceValue'), heightValue: $('#heightValue'), waypointValue: $('#waypointValue'),
  xrOverlay: $('#xrOverlay'), xrStatus: $('#xrStatus'), finishScan: $('#finishScan'), routePreview: $('#routePreview'),
  previewReadout: $('#previewReadout'), playRoute: $('#playRoute'), restartRoute: $('#restartRoute'), routeProgress: $('#routeProgress'),
  coordinateBounds: $('#coordinateBounds'), xBounds: $('#xBounds'), yBounds: $('#yBounds'), zBounds: $('#zBounds')
};
const toolHints = {
  origin: 'Tap an observed, walkable cell where you will start. It becomes (0, 0, 0).',
  target: 'Tap a measured cell to fill its X, Y, and Z coordinates below.',
  walkable: 'Tap only cells you have checked and know are traversable.',
  blocked: 'Tap observed cells that should be excluded from the route.'
};

function svgElement(name, attributes = {}) {
  const node = document.createElementNS(NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function cellAt(x, y) {
  if (state.scan?.cellsByKey instanceof Map) return state.scan.cellsByKey.get(`${x},${y}`) ?? null;
  return state.scan?.cells.find(cell => cell.x === x && cell.y === y) ?? null;
}

function absoluteCoordinate(cell) {
  return cell && state.scan ? coordinateForCell(state.scan, cell) : null;
}

function relativeCoordinate(cell) {
  if (!cell || !state.origin || !state.scan) return null;
  const point = absoluteCoordinate(cell);
  const origin = absoluteCoordinate(state.origin);
  return {
    x: Math.round((point.x - origin.x) * 100) / 100,
    y: Math.round((point.y - origin.y) * 100) / 100,
    z: Math.round((point.z - origin.z) * 100) / 100
  };
}

function formatCoordinate(cell) {
  const point = relativeCoordinate(cell);
  return point ? `(${point.x.toFixed(1)}, ${point.y.toFixed(1)}, ${point.z.toFixed(1)}) m` : '—';
}

function stopPlayback() {
  if (state.animationFrame !== null) cancelAnimationFrame(state.animationFrame);
  state.animationFrame = null;
  state.animationStart = 0;
  elements.playRoute.textContent = 'Play route';
}

function setProgress(progress) {
  state.routeProgress = Math.max(0, Math.min(1, progress));
  elements.routeProgress.value = String(Math.round(state.routeProgress * 1000));
  elements.previewReadout.textContent = `${Math.round(state.routeProgress * 100)}%`;
  renderMap();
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

function clearRouteMetrics() {
  elements.distanceValue.textContent = '—';
  elements.heightValue.textContent = '—';
  elements.waypointValue.textContent = '—';
  elements.routePreview.hidden = true;
  elements.playRoute.disabled = true;
  elements.restartRoute.disabled = true;
  elements.routeProgress.disabled = true;
  stopPlayback();
}

function showRouteMessage(title, message, error = false) {
  elements.routeOutput.replaceChildren();
  const heading = document.createElement('strong');
  heading.textContent = title;
  const detail = document.createElement('p');
  detail.textContent = message;
  elements.routeOutput.append(heading, detail);
  elements.routeOutput.classList.toggle('error', error);
}

function showRouteError(message) {
  state.route = null;
  clearRouteMetrics();
  showRouteMessage('Route unavailable', message, true);
  renderMap();
}

function updateReadouts({ syncTargetInputs = true } = {}) {
  elements.originReadout.textContent = formatCoordinate(state.origin);
  elements.targetReadout.textContent = formatCoordinate(state.target);
  elements.routeButton.disabled = !state.scan || !state.origin || !state.target;
  elements.coordinateInputs.disabled = !state.scan || !state.origin;
  document.querySelectorAll('.tool-button').forEach(button => { button.disabled = !state.scan; });
  if (state.target && syncTargetInputs) {
    const point = relativeCoordinate(state.target);
    elements.targetX.value = String(point.x);
    elements.targetY.value = String(point.y);
    elements.targetZ.value = String(point.z);
  }
}

function cellColor(z, minZ, maxZ) {
  const t = Math.max(0, Math.min(1, (z - minZ) / (maxZ - minZ || 1)));
  const low = [218, 228, 238];
  const high = [193, 184, 228];
  return `rgb(${low.map((value, i) => Math.round(value + (high[i] - value) * t)).join(',')})`;
}

function updateCoordinateBounds() {
  if (!state.scan) {
    elements.coordinateBounds.hidden = true;
    return;
  }
  const points = state.scan.cells.map(cell => state.origin ? relativeCoordinate(cell) : absoluteCoordinate(cell));
  const formatAxis = axis => {
    const values = points.map(point => point[axis]);
    const low = Math.min(...values), high = Math.max(...values);
    return `${low.toFixed(1)} to ${high.toFixed(1)} m`;
  };
  elements.xBounds.textContent = formatAxis('x');
  elements.yBounds.textContent = formatAxis('y');
  elements.zBounds.textContent = formatAxis('z');
  elements.coordinateBounds.hidden = false;
}

function pointOnRoute(progress, cellW, cellH) {
  const cells = state.route?.cells;
  if (!cells?.length) return null;
  const scaled = progress * Math.max(0, cells.length - 1);
  const index = Math.min(cells.length - 1, Math.floor(scaled));
  const next = Math.min(cells.length - 1, index + 1);
  const fraction = scaled - index;
  const x0 = cells[index].x * cellW + cellW / 2;
  const y0 = (state.scan.height - 1 - cells[index].y) * cellH + cellH / 2;
  const x1 = cells[next].x * cellW + cellW / 2;
  const y1 = (state.scan.height - 1 - cells[next].y) * cellH + cellH / 2;
  return { x: x0 + (x1 - x0) * fraction, y: y0 + (y1 - y0) * fraction };
}

function renderMap() {
  elements.mapSvg.replaceChildren();
  if (!state.scan) {
    elements.mapStage.classList.remove('has-map');
    elements.emptyState.hidden = Boolean(state.cameraStream);
    elements.coordinateBounds.hidden = true;
    return;
  }
  elements.mapStage.classList.add('has-map');
  elements.emptyState.hidden = true;
  elements.cameraPanel.hidden = true;
  const width = 720, height = 480;
  const cellW = width / state.scan.width, cellH = height / state.scan.height;
  const zValues = state.scan.cells.map(cell => cell.z);
  const minZ = Math.min(...zValues), maxZ = Math.max(...zValues);
  elements.mapSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  elements.mapSvg.setAttribute('aria-label', `Mapped area with ${state.scan.cells.length} observed cells`);
  elements.mapMeta.textContent = `${state.scan.width} × ${state.scan.height} cells · ${state.scan.cellSize} m resolution`;
  updateCoordinateBounds();
  const cellLayer = svgElement('g');
  for (const cell of state.scan.cells) {
    const rect = svgElement('rect', {
      x: cell.x * cellW + 1, y: (state.scan.height - 1 - cell.y) * cellH + 1,
      width: Math.max(1, cellW - 2), height: Math.max(1, cellH - 2), rx: 3,
      fill: cell.blocked ? '#59616b' : cellColor(cell.z, minZ, maxZ),
      class: `map-cell${!cell.observed ? ' cell-unknown' : ''}${cell.blocked ? ' cell-blocked' : ''}${cell.walkable ? ' cell-walkable' : ''}`,
      tabindex: '0', role: 'button',
      'aria-label': `Mapped cell ${formatCoordinate(cell)}${cell.walkable ? ', confirmed walkable' : ', not confirmed walkable'}`
    });
    rect.dataset.x = String(cell.x); rect.dataset.y = String(cell.y);
    rect.addEventListener('click', () => selectCell(cell));
    rect.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectCell(cell); }
    });
    cellLayer.append(rect);
  }
  elements.mapSvg.append(cellLayer);

  if (state.origin && state.target) {
    const ox = state.origin.x * cellW + cellW / 2;
    const oy = (state.scan.height - 1 - state.origin.y) * cellH + cellH / 2;
    const tx = state.target.x * cellW + cellW / 2;
    const ty = (state.scan.height - 1 - state.target.y) * cellH + cellH / 2;
    const references = svgElement('g');
    references.append(svgElement('path', { d: `M${ox} ${oy}H${tx}`, class: 'map-ref-line map-ref-x' }));
    references.append(svgElement('path', { d: `M${tx} ${oy}V${ty}`, class: 'map-ref-line map-ref-y' }));
    references.append(svgElement('circle', { cx: tx, cy: oy, r: 4, class: 'map-ref-corner' }));
    const point = relativeCoordinate(state.target);
    const xText = svgElement('text', { x: (ox + tx) / 2, y: oy + (ty < oy ? 17 : -8), class: 'map-ref-label map-ref-label-x', 'text-anchor': 'middle' });
    xText.textContent = `X ${point.x.toFixed(1)} m`;
    const yText = svgElement('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'map-ref-label map-ref-label-y', 'text-anchor': tx < ox ? 'end' : 'start' });
    yText.textContent = `Y ${point.y.toFixed(1)} m`;
    references.append(xText, yText);
    elements.mapSvg.append(references);
  }
  if (state.route?.cells.length > 1) {
    const path = state.route.cells.map((cell, i) => `${i ? 'L' : 'M'}${cell.x * cellW + cellW / 2} ${(state.scan.height - 1 - cell.y) * cellH + cellH / 2}`).join(' ');
    elements.mapSvg.append(svgElement('path', { d: path, class: 'map-route-line', 'aria-label': 'Calculated mapped route' }));
    const cursor = pointOnRoute(state.routeProgress, cellW, cellH);
    if (cursor) {
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 12, class: 'route-cursor-halo' }));
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 5, class: 'route-cursor' }));
    }
  }
  if (state.origin) addMarker(state.origin, 'map-origin-dot', cellW, cellH);
  if (state.target) addMarker(state.target, 'map-target-dot', cellW, cellH);
}

function addMarker(cell, className, cellW, cellH) {
  elements.mapSvg.append(svgElement('circle', {
    cx: cell.x * cellW + cellW / 2,
    cy: (state.scan.height - 1 - cell.y) * cellH + cellH / 2,
    r: 7, class: className
  }));
}

function selectCell(cell) {
  if (!state.scan || !cell.observed) return;
  state.route = null;
  clearRouteMetrics();
  if (state.mode === 'origin') {
    if (!cell.walkable || cell.blocked) return showRouteError('Confirm the origin cell as walkable first.');
    state.origin = cell;
    showRouteMessage('Origin set', 'This point is now (0, 0, 0). The map axes follow the direction of the scan.');
  } else if (state.mode === 'target') {
    state.target = cell;
    showRouteMessage('Destination selected', 'Coordinates are filled in below. Calculate the route when you are ready.');
  } else if (state.mode === 'walkable') {
    cell.walkable = true; cell.blocked = false;
    showRouteMessage('Cell confirmed', 'Choose another cell or set your route origin.');
  } else if (state.mode === 'blocked') {
    cell.blocked = true; cell.walkable = false;
    showRouteMessage('Cell blocked', 'The route planner will avoid this cell.');
  }
  updateReadouts(); renderMap();
}

function findTargetFromInputs() {
  if (!state.scan || !state.origin) return null;
  const raw = [elements.targetX.value, elements.targetY.value, elements.targetZ.value];
  if (raw.some(value => value.trim() === '')) return null;
  const [x, y, z] = raw.map(Number);
  if (![x, y, z].every(Number.isFinite)) return null;
  return cellForRelativeCoordinate(state.scan, state.origin, { x, y, z });
}

function onCoordinateInput() {
  state.target = findTargetFromInputs();
  state.route = null;
  clearRouteMetrics();
  updateReadouts({ syncTargetInputs: false });
  renderMap();
}

function calculateRoute() {
  if (!state.scan || !state.origin) return;
  const target = findTargetFromInputs();
  if (!target) return showRouteError('That XYZ point does not match an observed map cell. Choose a measured cell or adjust the coordinates.');
  state.target = target;
  try {
    state.route = findShortestPath(state.scan, state.origin, target, { maxSlopeDeg: 35 });
    if (!state.route) return showRouteError('No connected path exists through confirmed walkable cells below the 35° sample slope limit.');
    state.routeProgress = 0;
    elements.routeOutput.classList.remove('error');
    showRouteMessage('Shortest mapped path', `${state.route.distanceMeters.toFixed(1)} m through observed, confirmed cells. Experimental route only.`);
    elements.distanceValue.textContent = `${state.route.distanceMeters.toFixed(1)} m`;
    const vertical = state.route.verticalChangeMeters;
    elements.heightValue.textContent = `${vertical > 0 ? '+' : ''}${vertical.toFixed(1)} m`;
    elements.waypointValue.textContent = String(state.route.waypointCount);
    elements.routePreview.hidden = false;
    elements.playRoute.disabled = false;
    elements.restartRoute.disabled = false;
    elements.routeProgress.disabled = false;
    setProgress(0);
    updateReadouts();
    renderMap();
  } catch (error) { showRouteError(error.message); }
}

function animateRoute(timestamp) {
  if (!state.route) return stopPlayback();
  const duration = routePlaybackDuration();
  const progress = Math.min(1, (timestamp - state.animationStart) / duration);
  state.routeProgress = progress;
  elements.routeProgress.value = String(Math.round(progress * 1000));
  elements.previewReadout.textContent = `${Math.round(progress * 100)}%`;
  renderMap();
  if (progress >= 1) return stopPlayback();
  state.animationFrame = requestAnimationFrame(animateRoute);
}

function routePlaybackDuration() {
  return Math.min(18000, Math.max(5000, state.route.distanceMeters * 2200));
}

function togglePlayback() {
  if (!state.route) return;
  if (state.animationFrame !== null) return stopPlayback();
  if (state.routeProgress >= 1) setProgress(0);
  elements.playRoute.textContent = 'Pause route';
  state.animationStart = performance.now() - state.routeProgress * routePlaybackDuration();
  state.animationFrame = requestAnimationFrame(animateRoute);
}

function restartPlayback() {
  stopPlayback();
  setProgress(0);
}

function loadScan(rawScan, title = 'Live depth scan') {
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.cameraStream = null;
  elements.cameraPreview.srcObject = null;
  elements.cameraPanel.hidden = true;
  elements.closeCamera.hidden = true;
  elements.mapStage.classList.remove('camera-live');
  elements.scanButton.disabled = !state.depthSupport && !navigator.mediaDevices?.getUserMedia;
  elements.scanButton.textContent = state.depthSupport ? 'Start live scan' : 'Open live camera';
  state.scan = validateScan(rawScan);
  state.scan.cellsByKey = new Map(state.scan.cells.map(cell => [`${cell.x},${cell.y}`, cell]));
  state.origin = null; state.target = null; state.route = null; state.routeProgress = 0;
  elements.sessionLabel.textContent = 'SCAN READY · REVIEW CELLS';
  elements.mapTitle.textContent = title;
  elements.exportButton.disabled = false;
  showRouteMessage('Map loaded', 'Mark known walkable cells, then set the origin and destination.');
  clearRouteMetrics();
  setMode('walkable'); updateReadouts(); renderMap();
}

function exportScan() {
  if (!state.scan) return;
  const { cellsByKey, ...scanFile } = state.scan;
  const blob = new Blob([JSON.stringify(scanFile, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'coordinate-scan.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

async function importScan(file) {
  if (!file || file.size > 10 * 1024 * 1024) throw new Error('Choose a scan JSON file smaller than 10 MB.');
  loadScan(JSON.parse(await file.text()), 'Saved scan map');
}

async function closeCameraPreview() {
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.cameraStream = null;
  elements.cameraPreview.srcObject = null;
  elements.cameraPanel.hidden = true;
  elements.closeCamera.hidden = true;
  elements.emptyState.hidden = Boolean(state.scan);
  elements.scanButton.disabled = !state.depthSupport && !navigator.mediaDevices?.getUserMedia;
  elements.scanButton.textContent = state.depthSupport ? 'Start depth scan' : 'Open live camera';
  elements.mapStage.classList.remove('camera-live');
  elements.scanStatus.classList.remove('preview-only');
  elements.scanStatus.classList.toggle('supported', state.depthSupport);
  elements.scanStatus.classList.toggle('unsupported', !state.depthSupport);
  elements.sensorTitle.textContent = state.depthSupport ? 'AR session detected' : 'Camera available · depth unavailable';
  elements.sensorDescription.textContent = state.depthSupport
    ? 'Depth sensing is checked when you start. Camera access is requested only then.'
    : 'Camera preview is available, but this browser cannot provide measured depth for mapping.';
  elements.sessionLabel.textContent = state.scan ? 'SCAN READY · REVIEW CELLS' : 'READY WHEN YOU ARE';
  renderMap();
}

async function openCameraPreview(message) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open a camera. Use a secure HTTPS page in a supported browser.');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  state.cameraStream = stream;
  elements.cameraPreview.srcObject = stream;
  elements.cameraPanel.hidden = false;
  elements.emptyState.hidden = true;
  elements.closeCamera.hidden = false;
  elements.scanButton.disabled = true;
  elements.scanButton.textContent = 'Camera preview open';
  elements.mapStage.classList.add('camera-live');
  elements.scanStatus.classList.remove('unsupported');
  elements.scanStatus.classList.add('preview-only');
  elements.sensorTitle.textContent = 'Live camera preview';
  elements.sensorDescription.textContent = `${message} This video does not produce metric depth or a coordinate map.`;
  elements.sessionLabel.textContent = 'CAMERA PREVIEW · NO MAP CREATED';
}

async function startScan() {
  if (state.cameraStream) return;
  if (!state.depthSupport) {
    try { await openCameraPreview('Camera access started by your tap.'); }
    catch (error) {
      elements.sensorTitle.textContent = 'Camera could not open';
      elements.sensorDescription.textContent = error.message;
      elements.scanStatus.classList.add('unsupported');
    }
    return;
  }
  elements.scanButton.disabled = true;
  elements.scanButton.innerHTML = 'Starting depth scan… <span aria-hidden="true">↗</span>';
  try {
    const active = await startDepthScan({ overlayRoot: elements.xrOverlay, onStatus: text => { elements.xrStatus.textContent = text; } });
    state.activeScan = active;
    elements.xrOverlay.hidden = false;
    elements.sessionLabel.textContent = 'DEPTH SCAN ACTIVE';
    const result = await active.finished;
    elements.xrOverlay.hidden = true;
    state.activeScan = null;
    const scan = scanPointsToGrid(result.points);
    scan.metadata.depthViews = result.depthFrames;
    loadScan(scan, 'Live depth scan');
    elements.sensorTitle.textContent = 'Depth scan complete';
    elements.sensorDescription.textContent = `${result.depthFrames} depth views captured on this device. Review the cells before routing.`;
    elements.scanStatus.classList.add('supported');
  } catch (error) {
    elements.xrOverlay.hidden = true;
    elements.scanStatus.classList.remove('supported');
    elements.scanStatus.classList.add('unsupported');
    elements.sensorTitle.textContent = 'Depth scan could not start';
    elements.sensorDescription.textContent = error.message;
    elements.sessionLabel.textContent = 'SCAN NOT STARTED';
    if (/depth/i.test(error.message) && navigator.mediaDevices?.getUserMedia) state.depthSupport = false;
  } finally {
    elements.scanButton.disabled = false;
    elements.scanButton.textContent = state.depthSupport ? 'Try depth scan again' : 'Open live camera';
  }
}

async function checkDevice() {
  const result = await detectDepthSupport();
  state.depthSupport = result.supported;
  const cameraAvailable = Boolean(navigator.mediaDevices?.getUserMedia);
  elements.scanStatus.classList.toggle('supported', result.supported);
  elements.scanStatus.classList.toggle('unsupported', !result.supported);
  if (result.supported) {
    elements.sensorTitle.textContent = 'AR camera available';
    elements.sensorDescription.textContent = 'Depth sensing is checked when you start. Camera access is requested only then.';
    elements.scanButton.disabled = false;
    elements.scanButton.textContent = 'Start live scan';
  } else {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    elements.sensorTitle.textContent = cameraAvailable ? 'Camera available · depth unavailable' : 'Depth scanner not detected';
    elements.sensorDescription.textContent = isIOS
      ? 'You can open a live preview, but iPhone Safari cannot provide LiDAR depth to this website. The preview will not create a map.'
      : `${result.message} A camera preview can be opened, but video alone cannot create measured XYZ coordinates.`;
    elements.scanButton.disabled = !cameraAvailable;
    elements.scanButton.textContent = cameraAvailable ? 'Open live camera' : 'Camera unavailable';
  }
}

document.querySelectorAll('.tool-button').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
elements.scanButton.addEventListener('click', startScan);
elements.closeCamera.addEventListener('click', closeCameraPreview);
elements.finishScan.addEventListener('click', async () => { await state.activeScan?.stop(); });
elements.routeButton.addEventListener('click', calculateRoute);
elements.exportButton.addEventListener('click', exportScan);
elements.playRoute.addEventListener('click', togglePlayback);
elements.restartRoute.addEventListener('click', restartPlayback);
elements.routeProgress.addEventListener('input', event => {
  stopPlayback();
  setProgress(Number(event.target.value) / 1000);
});
for (const input of [elements.targetX, elements.targetY, elements.targetZ]) input.addEventListener('input', onCoordinateInput);
$('#scanFile').addEventListener('change', async event => {
  try { await importScan(event.target.files?.[0]); }
  catch (error) { showRouteError(error.message || 'This scan file could not be read.'); }
  event.target.value = '';
});

window.addEventListener('pagehide', () => {
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.activeScan?.stop();
  stopPlayback();
});

setMode('walkable');
renderMap();
checkDevice();
