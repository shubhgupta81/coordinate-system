import { coordinateForCell, findShortestPath, validateScan } from './src/planner.js';
import { detectDepthSupport, scanPointsToGrid, startDepthScan } from './src/scanner.js';

const $ = selector => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const state = { scan: null, origin: null, target: null, route: null, mode: 'origin', activeScan: null };
const elements = {
  scanButton: $('#scanButton'), scanStatus: $('#scanStatus'), sensorTitle: $('#sensorTitle'), sensorDescription: $('#sensorDescription'),
  sessionLabel: $('#sessionLabel'), mapTitle: $('#mapTitle'), mapMeta: $('#mapMeta'), mapStage: $('#mapStage'), mapSvg: $('#mapSvg'),
  emptyState: $('#emptyState'), routeButton: $('#routeButton'), routeOutput: $('#routeOutput'), originReadout: $('#originReadout'), targetReadout: $('#targetReadout'),
  targetX: $('#targetX'), targetY: $('#targetY'), toolHint: $('#toolHint'), exportButton: $('#exportScan'), distanceValue: $('#distanceValue'),
  heightValue: $('#heightValue'), waypointValue: $('#waypointValue'), xrOverlay: $('#xrOverlay'), xrStatus: $('#xrStatus'), finishScan: $('#finishScan')
};
const toolHints = {
  origin: 'Tap an observed cell to set the origin. It becomes your (0, 0, 0) reference.',
  target: 'Tap an observed cell to choose your destination.',
  walkable: 'Tap observed cells you have confirmed are traversable.',
  blocked: 'Tap observed cells that should be excluded from the route.'
};

function svgElement(name, attributes = {}) {
  const node = document.createElementNS(NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function cellAt(x, y) { return state.scan?.cells.find(cell => cell.x === x && cell.y === y) ?? null; }
function cellKey(cell) { return `${cell.x},${cell.y}`; }
function originCoordinate(cell) {
  if (!cell || !state.scan) return null;
  return coordinateForCell(state.scan, cell);
}
function relativeCoordinate(cell) {
  if (!cell || !state.origin || !state.scan) return null;
  const p = originCoordinate(cell);
  const o = originCoordinate(state.origin);
  return { x: Math.round((p.x - o.x) * 100) / 100, y: Math.round((p.y - o.y) * 100) / 100, z: Math.round((p.z - o.z) * 100) / 100 };
}
function formatCoordinate(cell) {
  const p = relativeCoordinate(cell);
  return p ? `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) m` : '—';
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

function showRouteError(message) {
  state.route = null;
  elements.routeOutput.classList.add('error');
  elements.routeOutput.innerHTML = `<strong>Route unavailable</strong><p>${message}</p>`;
  elements.distanceValue.textContent = '—';
  elements.heightValue.textContent = '—';
  elements.waypointValue.textContent = '—';
  renderMap();
}

function updateReadouts() {
  elements.originReadout.textContent = formatCoordinate(state.origin);
  elements.targetReadout.textContent = formatCoordinate(state.target);
  if (state.scan && state.origin && state.target) {
    const p = relativeCoordinate(state.target);
    elements.targetX.value = String(p.x);
    elements.targetY.value = String(p.y);
    elements.targetX.step = String(state.scan.cellSize);
    elements.targetY.step = String(state.scan.cellSize);
  }
  elements.routeButton.disabled = !state.scan || !state.origin || !state.target;
  document.querySelectorAll('.tool-button').forEach(button => { button.disabled = !state.scan; });
}

function cellColor(z, minZ, maxZ) {
  const t = Math.max(0, Math.min(1, (z - minZ) / (maxZ - minZ || 1)));
  const from = [53, 83, 65], to = [153, 137, 101];
  return `rgb(${from.map((value, i) => Math.round(value + (to[i] - value) * t)).join(',')})`;
}

function renderMap() {
  elements.mapSvg.replaceChildren();
  if (!state.scan) {
    elements.mapStage.classList.remove('has-map');
    elements.emptyState.hidden = false;
    return;
  }
  elements.mapStage.classList.add('has-map');
  elements.emptyState.hidden = true;
  const width = 720, height = 480;
  const cellW = width / state.scan.width, cellH = height / state.scan.height;
  const zValues = state.scan.cells.map(cell => cell.z);
  const minZ = Math.min(...zValues), maxZ = Math.max(...zValues);
  elements.mapSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  elements.mapSvg.setAttribute('aria-label', `Imported depth map with ${state.scan.cells.length} observed cells`);
  elements.mapMeta.textContent = `${state.scan.width} × ${state.scan.height} cells · ${state.scan.cellSize} m resolution`;
  const cellLayer = svgElement('g');
  for (const cell of state.scan.cells) {
    const rect = svgElement('rect', {
      x: cell.x * cellW + 1, y: (state.scan.height - 1 - cell.y) * cellH + 1, width: Math.max(1, cellW - 2), height: Math.max(1, cellH - 2), rx: 2,
      fill: cell.blocked ? '#111916' : cellColor(cell.z, minZ, maxZ),
      class: `map-cell${!cell.observed ? ' cell-unknown' : ''}${cell.blocked ? ' cell-blocked' : ''}${cell.walkable ? ' cell-walkable' : ''}`,
      tabindex: '0', role: 'button', 'aria-label': `Observed cell ${formatCoordinate(cell)}${cell.walkable ? ', confirmed walkable' : ', not confirmed walkable'}`
    });
    rect.dataset.x = String(cell.x); rect.dataset.y = String(cell.y);
    rect.addEventListener('click', () => selectCell(cell));
    rect.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectCell(cell); } });
    cellLayer.append(rect);
  }
  elements.mapSvg.append(cellLayer);

  if (state.origin && state.target) {
    const ox = state.origin.x * cellW + cellW / 2;
    const oy = (state.scan.height - 1 - state.origin.y) * cellH + cellH / 2;
    const tx = state.target.x * cellW + cellW / 2;
    const ty = (state.scan.height - 1 - state.target.y) * cellH + cellH / 2;
    const ref = svgElement('g');
    ref.append(svgElement('path', { d: `M${ox} ${oy}H${tx}`, class: 'map-ref-line map-ref-x' }));
    ref.append(svgElement('path', { d: `M${tx} ${oy}V${ty}`, class: 'map-ref-line map-ref-y' }));
    ref.append(svgElement('circle', { cx: tx, cy: oy, r: 4, class: 'map-ref-corner' }));
    const p = relativeCoordinate(state.target);
    const xText = svgElement('text', { x: (ox + tx) / 2, y: oy + (ty < oy ? 17 : -8), class: 'map-ref-label', fill: '#9fddc9', 'text-anchor': 'middle' });
    xText.textContent = `ΔX ${p.x.toFixed(1)} m`;
    const yText = svgElement('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'map-ref-label', fill: '#f1d98a', 'text-anchor': tx < ox ? 'end' : 'start' });
    yText.textContent = `ΔY ${p.y.toFixed(1)} m`;
    ref.append(xText, yText); elements.mapSvg.append(ref);
  }
  if (state.route?.cells.length > 1) {
    const d = state.route.cells.map((cell, i) => `${i ? 'L' : 'M'}${cell.x * cellW + cellW / 2} ${(state.scan.height - 1 - cell.y) * cellH + cellH / 2}`).join(' ');
    elements.mapSvg.append(svgElement('path', { d, class: 'map-route-line', 'aria-label': 'Calculated route' }));
  }
  if (state.origin) addMarker(state.origin, 'map-origin-dot', cellW, cellH);
  if (state.target) addMarker(state.target, 'map-target-dot', cellW, cellH);
}

function addMarker(cell, className, cellW, cellH) {
  elements.mapSvg.append(svgElement('circle', { cx: cell.x * cellW + cellW / 2, cy: (state.scan.height - 1 - cell.y) * cellH + cellH / 2, r: 6, class: className }));
}

function selectCell(cell) {
  if (!state.scan || !cell.observed) return;
  state.route = null;
  if (state.mode === 'origin') {
    if (!cell.walkable || cell.blocked) return showRouteError('Confirm the origin cell as walkable first.');
    state.origin = cell;
  } else if (state.mode === 'target') {
    state.target = cell;
  } else if (state.mode === 'walkable') {
    cell.walkable = true; cell.blocked = false;
  } else if (state.mode === 'blocked') {
    cell.blocked = true; cell.walkable = false;
  }
  updateReadouts(); renderMap();
}

function calculateRoute() {
  if (!state.scan || !state.origin || !state.target) return;
  try {
    state.route = findShortestPath(state.scan, state.origin, state.target, { maxSlopeDeg: 35 });
    if (!state.route) return showRouteError('No connected path exists through confirmed walkable cells below the 35° sample slope limit.');
    elements.routeOutput.classList.remove('error');
    elements.routeOutput.innerHTML = `<strong>Shortest mapped path · ${state.route.distanceMeters.toFixed(1)} m</strong><p>Only observed, confirmed cells are used. This is an experimental map route.</p>`;
    elements.distanceValue.textContent = `${state.route.distanceMeters.toFixed(1)} m`;
    const vertical = state.route.verticalChangeMeters;
    elements.heightValue.textContent = `${vertical > 0 ? '+' : ''}${vertical.toFixed(1)} m`;
    elements.waypointValue.textContent = String(state.route.waypointCount);
    renderMap();
  } catch (error) { showRouteError(error.message); }
}

function loadScan(scan, title = 'Imported depth scan') {
  state.scan = validateScan(scan);
  state.origin = null; state.target = null; state.route = null;
  elements.sessionLabel.textContent = 'SCAN LOADED · REVIEW CELLS';
  elements.mapTitle.textContent = title;
  elements.mapMeta.textContent = `${scan.width} × ${scan.height} cells · ${scan.cellSize} m resolution`;
  elements.exportButton.disabled = false;
  elements.routeOutput.classList.remove('error');
  elements.routeOutput.innerHTML = '<strong>Map loaded</strong><p>Confirm a connected set of observed cells as walkable.</p>';
  elements.distanceValue.textContent = '—'; elements.heightValue.textContent = '—'; elements.waypointValue.textContent = '—';
  setMode('walkable'); updateReadouts(); renderMap();
}

function exportScan() {
  if (!state.scan) return;
  const blob = new Blob([JSON.stringify(state.scan, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'fieldnote-scan.json'; link.click();
  URL.revokeObjectURL(link.href);
}

async function importScan(file) {
  if (!file || file.size > 10 * 1024 * 1024) throw new Error('Choose a scan JSON file smaller than 10 MB.');
  const scan = JSON.parse(await file.text());
  loadScan(scan);
}

async function startScan() {
  elements.scanButton.disabled = true;
  elements.scanButton.textContent = 'Starting secure depth session…';
  try {
    const active = await startDepthScan({ overlayRoot: elements.xrOverlay, onStatus: text => { elements.xrStatus.textContent = text; } });
    state.activeScan = active;
    elements.xrOverlay.hidden = false;
    elements.scanButton.textContent = 'Depth scan active';
    elements.sessionLabel.textContent = 'DEPTH SCAN ACTIVE';
    const result = await active.finished;
    elements.xrOverlay.hidden = true;
    state.activeScan = null;
    const scan = scanPointsToGrid(result.points);
    scan.metadata.depthViews = result.depthFrames;
    loadScan(scan, 'Live WebXR depth scan');
    elements.sensorTitle.textContent = 'Depth scan complete';
    elements.sensorDescription.textContent = `${result.depthFrames} depth views captured on this device. Review cells before routing.`;
    elements.scanStatus.classList.add('supported');
    elements.scanButton.textContent = 'Scan another area';
    elements.sessionLabel.textContent = 'SCAN READY · REVIEW CELLS';
  } catch (error) {
    elements.xrOverlay.hidden = true;
    elements.scanStatus.classList.remove('supported');
    elements.scanStatus.classList.add('unsupported');
    elements.sensorTitle.textContent = 'Depth scan could not start';
    elements.sensorDescription.textContent = error.message;
    elements.scanButton.textContent = 'Try depth scan again';
  } finally {
    elements.scanButton.disabled = false;
  }
}

async function checkDevice() {
  const result = await detectDepthSupport();
  elements.scanStatus.classList.toggle('supported', result.supported);
  elements.scanStatus.classList.toggle('unsupported', !result.supported);
  if (result.supported) {
    elements.sensorTitle.textContent = 'WebXR AR available';
    elements.sensorDescription.textContent = 'Depth access is requested only when you start a scan.';
    elements.scanButton.disabled = false;
    elements.scanButton.textContent = 'Start depth scan →';
  } else {
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    elements.sensorTitle.textContent = isIOS ? 'iPhone browser depth unavailable' : 'No WebXR depth scanner detected';
    elements.sensorDescription.textContent = isIOS
      ? 'Safari cannot pass LiDAR depth to a website. A native ARKit scanner on a LiDAR iPhone is required; import its scan file here.'
      : `${result.message} Import a compatible Fieldnote scan file to continue.`;
    elements.scanButton.disabled = true;
    elements.scanButton.textContent = isIOS ? 'Native LiDAR scanner required' : 'Depth scanner unavailable';
  }
}

document.querySelectorAll('.tool-button').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
elements.scanButton.addEventListener('click', startScan);
elements.finishScan.addEventListener('click', async () => { await state.activeScan?.stop(); });
elements.routeButton.addEventListener('click', calculateRoute);
elements.exportButton.addEventListener('click', exportScan);
$('#scanFile').addEventListener('change', async event => {
  try { await importScan(event.target.files?.[0]); }
  catch (error) { showRouteError(error.message || 'This scan file could not be read.'); }
  event.target.value = '';
});
function applyTargetInputs() {
  if (!state.scan || !state.origin) return;
  const x = Number(elements.targetX.value), y = Number(elements.targetY.value);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const cellX = state.origin.x + Math.round(x / state.scan.cellSize);
  const cellY = state.origin.y + Math.round(y / state.scan.cellSize);
  const target = cellAt(cellX, cellY);
  if (!target?.observed) return showRouteError('That coordinate is not inside an observed scan cell.');
  state.target = target; state.route = null; updateReadouts(); renderMap();
}
elements.targetX.addEventListener('change', applyTargetInputs);
elements.targetY.addEventListener('change', applyTargetInputs);
setMode('origin'); renderMap(); checkDevice();
