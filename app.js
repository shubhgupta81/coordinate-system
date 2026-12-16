import { cellDimensions, cellForRelativeCoordinate, coordinateForCell, findShortestPath, validateScan } from './src/planner.js';
import { detectDepthSupport, scanPointsToGrid, startDepthScan as beginDepthScan } from './src/scanner.js';
import { captureLumaSignature, createCameraTraceScan, frameDifference, nextCheckpoint } from './src/phone-scan.js';
import { parsePointCloud, parsePointCloudBuffer } from './src/point-cloud.js';
import {
  MAX_AREA_METERS, MIN_AREA_METERS, computeGridCounts, computeTickIndices,
  createImageCoordinateScan, formatAxisNumber, formatLength, fromMeters,
  imageCoordinateFromRatio, toMeters
} from './src/image-grid.js';
import { initHeroEffects } from './src/hero-effects.js?v=tilt-soft-2';

const $ = selector => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const state = {
  scan: null, origin: null, target: null, route: null, activeScan: null, routeWorker: null, routing: false,
  cameraStream: null, cameraMode: null, depthSupport: false, phonePoints: [], phoneFrameChanges: [],
  lastFrameSignature: null, selectedHeading: 0, routeProgress: 0, animationFrame: null, animationStart: 0,
  saveContext: null, saveOpener: null, depthFinishing: false, routeRequestId: 0,
  pendingImage: null, mapImage: null, imageClickMode: 'start', imagePlotMetrics: null
};
const elements = {
  scanFile: $('#scanFile'), fileStatus: $('#fileStatus'), depthScan: $('#depthScan'), depthStatus: $('#depthStatus'),
  phoneScan: $('#phoneScan'), phoneStatus: $('#phoneStatus'), imageGridFile: $('#imageGridFile'), imageGridStatus: $('#imageGridStatus'),
  imageGridPanel: $('#imageGridPanel'), imageGridSummary: $('#imageGridSummary'), closeImageGrid: $('#closeImageGrid'),
  imagePreviewImg: $('#imagePreviewImg'), imagePreviewMeta: $('#imagePreviewMeta'), imageGridForm: $('#imageGridForm'),
  areaPresets: $('#areaPresets'), areaUnit: $('#areaUnit'), areaWidth: $('#areaWidth'), areaHeight: $('#areaHeight'),
  gridDivisions: $('#gridDivisions'), matchImageAspect: $('#matchImageAspect'), refElevation: $('#refElevation'),
  gridCalcNote: $('#gridCalcNote'), gridFormError: $('#gridFormError'),
  capturePanel: $('#capturePanel'), captureMode: $('#captureMode'), captureTitle: $('#captureTitle'), captureDescription: $('#captureDescription'),
  closeCapture: $('#closeCapture'), captureStage: $('#captureStage'), cameraVideo: $('#cameraVideo'), cameraHint: $('#cameraHint'),
  phoneControls: $('#phoneControls'), checkpointHeading: $('#checkpointHeading'), phoneMessage: $('#phoneMessage'), phonePointCount: $('#phonePointCount'),
  distanceWalked: $('#distanceWalked'), addCheckpoint: $('#addCheckpoint'), captureStatus: $('#captureStatus'), saveSection: $('#saveSection'), finishSection: $('#finishSection'),
  saveConfirm: $('#saveConfirm'), saveHeading: $('#saveHeading'), saveMessage: $('#saveMessage'), saveContinue: $('#saveContinue'), saveFinish: $('#saveFinish'), saveCancel: $('#saveCancel'),
  depthHud: $('#depthHud'), depthProgress: $('#depthProgress'), xrOverlay: $('#xrOverlay'), xrStatus: $('#xrStatus'),
  mapSection: $('#mapSection'), mapTitle: $('#mapTitle'), mapMeta: $('#mapMeta'), mapStage: $('#mapStage'), mapSvg: $('#mapSvg'), mapEmpty: $('#mapEmpty'),
  saveMap: $('#saveMap'), adjustImageGrid: $('#adjustImageGrid'), downloadGridImage: $('#downloadGridImage'),
  imageMapToolbar: $('#imageMapToolbar'), cursorReadout: $('#cursorReadout'), legendBlocked: $('#legendBlocked'),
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
function isImageMapActive() {
  return Boolean(state.scan?.metadata?.source === 'image-coordinate-grid' && state.mapImage?.dataUrl);
}
function displayUnitForScan() {
  return state.scan?.metadata?.displayUnit === 'km' ? 'km' : 'm';
}
function formatCoordinate(cell) {
  const point = mapCoordinate(cell);
  if (!point) return '—';
  const unit = displayUnitForScan();
  if (unit === 'km') return `(${formatAxisNumber(point.x, 'km')}, ${formatAxisNumber(point.y, 'km')}, ${point.z.toFixed(1)} m) km`;
  return `(${point.x.toFixed(1)}, ${point.y.toFixed(1)}, ${point.z.toFixed(1)}) m`;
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
  if (state.scan.metadata?.source === 'image-coordinate-grid') {
    const step = cellDimensions(state.scan);
    return {
      x: { min: state.scan.origin.x, max: state.scan.origin.x + state.scan.width * step.x },
      y: { min: state.scan.origin.y, max: state.scan.origin.y + state.scan.height * step.y },
      z: { min: state.scan.origin.z, max: state.scan.origin.z }
    };
  }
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
  const unit = displayUnitForScan();
  const format = range => unit === 'km'
    ? `${formatAxisNumber(range.min, 'km')} to ${formatAxisNumber(range.max, 'km')} km`
    : `${range.min.toFixed(1)} to ${range.max.toFixed(1)} m`;
  elements.xRange.textContent = format(bounds.x);
  elements.yRange.textContent = format(bounds.y);
  if (state.scan.metadata?.source === 'image-coordinate-grid') {
    const refElev = state.scan.metadata?.referenceElevationMeters;
    elements.zRange.textContent = Number.isFinite(refElev) ? `Not measured (ref: ${refElev.toLocaleString('en-US')} m)` : 'Not measured';
    elements.limitsNote.textContent = '2D image grid: origin (0, 0) is bottom-left across your uploaded image.';
  } else if (state.scan.metadata?.elevationAvailable === false) {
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

function pointOnRoute(progress, cellW, cellH, offsetX = 0, offsetY = 0) {
  const cells = state.route?.cells;
  if (!cells?.length) return null;
  const scaled = progress * Math.max(0, cells.length - 1);
  const index = Math.min(cells.length - 1, Math.floor(scaled));
  const next = Math.min(cells.length - 1, index + 1);
  const ratio = scaled - index;
  const x0 = offsetX + cells[index].x * cellW + cellW / 2;
  const y0 = offsetY + (state.scan.height - 1 - cells[index].y) * cellH + cellH / 2;
  const x1 = offsetX + cells[next].x * cellW + cellW / 2;
  const y1 = offsetY + (state.scan.height - 1 - cells[next].y) * cellH + cellH / 2;
  return { x: x0 + (x1 - x0) * ratio, y: y0 + (y1 - y0) * ratio };
}

function activeGridGeometry() {
  if (!state.scan) return null;
  if (isImageMapActive() && state.imagePlotMetrics) {
    const { margin, plotW, plotH } = state.imagePlotMetrics;
    return {
      offsetX: margin.left,
      offsetY: margin.top,
      cellW: plotW / state.scan.width,
      cellH: plotH / state.scan.height
    };
  }
  return {
    offsetX: 0,
    offsetY: 0,
    cellW: 720 / state.scan.width,
    cellH: 480 / state.scan.height
  };
}

function updateRouteCursor() {
  const geom = activeGridGeometry();
  const halo = elements.mapSvg.querySelector('.route-cursor-halo');
  const dot = elements.mapSvg.querySelector('.route-cursor');
  if (!geom || !halo || !dot) return false;
  const cursor = pointOnRoute(state.routeProgress, geom.cellW, geom.cellH, geom.offsetX, geom.offsetY);
  if (!cursor) return false;
  halo.setAttribute('cx', String(cursor.x));
  halo.setAttribute('cy', String(cursor.y));
  dot.setAttribute('cx', String(cursor.x));
  dot.setAttribute('cy', String(cursor.y));
  return true;
}

function addMarker(cell, className, cellW, cellH, offsetX = 0, offsetY = 0) {
  elements.mapSvg.append(svgElement('circle', {
    cx: offsetX + cell.x * cellW + cellW / 2,
    cy: offsetY + (state.scan.height - 1 - cell.y) * cellH + cellH / 2,
    r: 7, class: className
  }));
}

function renderOverlayRouteAndMarkers(cellW, cellH, offsetX, offsetY) {
  const unit = displayUnitForScan();
  if (state.origin && state.target) {
    const ox = offsetX + state.origin.x * cellW + cellW / 2;
    const oy = offsetY + (state.scan.height - 1 - state.origin.y) * cellH + cellH / 2;
    const tx = offsetX + state.target.x * cellW + cellW / 2;
    const ty = offsetY + (state.scan.height - 1 - state.target.y) * cellH + cellH / 2;
    const refs = svgElement('g');
    refs.append(svgElement('path', { d: `M${ox} ${oy}H${tx}`, class: 'map-ref-line map-ref-x' }));
    refs.append(svgElement('path', { d: `M${tx} ${oy}V${ty}`, class: 'map-ref-line map-ref-y' }));
    refs.append(svgElement('circle', { cx: tx, cy: oy, r: 4, class: 'map-ref-corner' }));
    const point = relativeCoordinate(state.target);
    const xLabel = svgElement('text', { x: (ox + tx) / 2, y: oy + (ty < oy ? 16 : -8), class: 'map-ref-label map-ref-label-x', 'text-anchor': 'middle' });
    xLabel.textContent = `X ${unit === 'km' ? `${formatAxisNumber(point.x, 'km')} km` : `${point.x.toFixed(1)} m`}`;
    const yLabel = svgElement('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'map-ref-label map-ref-label-y', 'text-anchor': tx < ox ? 'end' : 'start' });
    yLabel.textContent = `Y ${unit === 'km' ? `${formatAxisNumber(point.y, 'km')} km` : `${point.y.toFixed(1)} m`}`;
    refs.append(xLabel, yLabel);
    elements.mapSvg.append(refs);
  }
  if (state.route?.cells.length > 1) {
    const path = state.route.cells
      .map((cell, index) => `${index ? 'L' : 'M'}${offsetX + cell.x * cellW + cellW / 2} ${offsetY + (state.scan.height - 1 - cell.y) * cellH + cellH / 2}`)
      .join(' ');
    if (isImageMapActive()) {
      elements.mapSvg.append(svgElement('path', { d: path, stroke: 'rgba(255,255,255,0.85)', 'stroke-width': 6, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    elements.mapSvg.append(svgElement('path', { d: path, class: 'map-route-line', 'aria-label': 'Suggested route' }));
    const cursor = pointOnRoute(state.routeProgress, cellW, cellH, offsetX, offsetY);
    if (cursor) {
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 12, class: 'route-cursor-halo' }));
      elements.mapSvg.append(svgElement('circle', { cx: cursor.x, cy: cursor.y, r: 5, class: 'route-cursor' }));
    }
  }
  if (state.origin) addMarker(state.origin, 'map-origin-dot', cellW, cellH, offsetX, offsetY);
  if (state.target) addMarker(state.target, 'map-target-dot', cellW, cellH, offsetX, offsetY);
}

function renderImageGridMap() {
  const margin = { top: 30, right: 24, bottom: 44, left: 60 };
  const plotW = 760;
  const plotH = Math.max(260, Math.min(920, Math.round(plotW * (state.mapImage.height / state.mapImage.width))));
  const svgW = plotW + margin.left + margin.right;
  const svgH = plotH + margin.top + margin.bottom;
  state.imagePlotMetrics = { margin, plotW, plotH, svgW, svgH };
  elements.mapStage.classList.add('has-image-grid');
  elements.mapStage.style.aspectRatio = `${svgW} / ${svgH}`;
  elements.mapSvg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
  elements.mapSvg.setAttribute('aria-label', `Image coordinate grid with ${state.scan.width} by ${state.scan.height} cells`);

  elements.mapSvg.append(svgElement('rect', { x: 0, y: 0, width: svgW, height: svgH, class: 'image-grid-bg' }));
  const photo = svgElement('image', {
    href: state.mapImage.dataUrl, x: margin.left, y: margin.top, width: plotW, height: plotH, preserveAspectRatio: 'none'
  });
  elements.mapSvg.append(photo);

  const cellW = plotW / state.scan.width;
  const cellH = plotH / state.scan.height;
  const cellLayer = svgElement('g');
  for (const cell of state.scan.cells) {
    cellLayer.append(svgElement('rect', {
      x: margin.left + cell.x * cellW,
      y: margin.top + (state.scan.height - 1 - cell.y) * cellH,
      width: cellW,
      height: cellH,
      class: `map-cell image-cell${cell.blocked ? ' cell-blocked' : ''}`,
      'aria-label': `Grid cell ${formatCoordinate(cell)}${cell.blocked ? ', blocked' : ''}`
    }));
  }
  elements.mapSvg.append(cellLayer);

  const xTicks = computeTickIndices(state.scan.width);
  const yTicks = computeTickIndices(state.scan.height);
  const xTickSet = new Set(xTicks);
  const yTickSet = new Set(yTicks);
  const gridLayer = svgElement('g');
  for (let col = 1; col < state.scan.width; col += 1) {
    const x = margin.left + col * cellW;
    const major = xTickSet.has(col);
    gridLayer.append(svgElement('line', { x1: x, y1: margin.top, x2: x, y2: margin.top + plotH, class: major ? 'image-grid-line-major-shadow' : 'image-grid-line-minor-shadow' }));
    gridLayer.append(svgElement('line', { x1: x, y1: margin.top, x2: x, y2: margin.top + plotH, class: major ? 'image-grid-line-major' : 'image-grid-line-minor' }));
  }
  for (let row = 1; row < state.scan.height; row += 1) {
    const y = margin.top + (state.scan.height - row) * cellH;
    const major = yTickSet.has(row);
    gridLayer.append(svgElement('line', { x1: margin.left, y1: y, x2: margin.left + plotW, y2: y, class: major ? 'image-grid-line-major-shadow' : 'image-grid-line-minor-shadow' }));
    gridLayer.append(svgElement('line', { x1: margin.left, y1: y, x2: margin.left + plotW, y2: y, class: major ? 'image-grid-line-major' : 'image-grid-line-minor' }));
  }
  elements.mapSvg.append(gridLayer);
  elements.mapSvg.append(svgElement('rect', { x: margin.left, y: margin.top, width: plotW, height: plotH, class: 'image-grid-border' }));

  const unit = displayUnitForScan();
  const step = cellDimensions(state.scan);
  const axisLayer = svgElement('g');
  const scaleTag = svgElement('text', { x: margin.left, y: 19, class: 'image-scale-badge' });
  const refElev = state.scan.metadata?.referenceElevationMeters;
  const elevText = Number.isFinite(refElev) ? ` · REF ${refElev.toLocaleString('en-US')} m` : '';
  const cellLabel = Math.abs(step.x - step.y) < 1e-6
    ? `${formatLength(step.x, unit)}/cell`
    : `${formatLength(step.x, unit)}×${formatLength(step.y, unit)}/cell`;
  scaleTag.textContent = `AREA ${formatLength(state.scan.width * step.x, unit)} × ${formatLength(state.scan.height * step.y, unit)} · ${state.scan.width}×${state.scan.height} GRID (${cellLabel})${elevText}`;
  axisLayer.append(scaleTag);

  for (const col of xTicks) {
    const x = margin.left + col * cellW;
    const y = margin.top + plotH;
    axisLayer.append(svgElement('line', { x1: x, y1: y, x2: x, y2: y + 5, class: 'image-grid-tick' }));
    const label = svgElement('text', { x, y: y + 17, class: 'image-axis-label', 'text-anchor': col === 0 ? 'start' : col === state.scan.width ? 'end' : 'middle' });
    label.textContent = col === state.scan.width ? `${formatAxisNumber(col * step.x, unit)} ${unit}` : formatAxisNumber(col * step.x, unit);
    axisLayer.append(label);
  }
  const xTitle = svgElement('text', { x: margin.left + plotW / 2, y: margin.top + plotH + 34, class: 'image-axis-title', 'text-anchor': 'middle' });
  xTitle.textContent = `X · RIGHT (${unit.toUpperCase()}) →`;
  axisLayer.append(xTitle);

  for (const row of yTicks) {
    const x = margin.left;
    const y = margin.top + (state.scan.height - row) * cellH;
    axisLayer.append(svgElement('line', { x1: x - 5, y1: y, x2: x, y2: y, class: 'image-grid-tick' }));
    const label = svgElement('text', { x: x - 9, y: y + 3, class: 'image-axis-label', 'text-anchor': 'end' });
    label.textContent = row === state.scan.height ? `${formatAxisNumber(row * step.y, unit)} ${unit}` : formatAxisNumber(row * step.y, unit);
    axisLayer.append(label);
  }
  const yTitle = svgElement('text', {
    x: 15, y: margin.top + plotH / 2, class: 'image-axis-title', 'text-anchor': 'middle',
    transform: `rotate(-90 15 ${margin.top + plotH / 2})`
  });
  yTitle.textContent = `Y · FORWARD (${unit.toUpperCase()}) →`;
  axisLayer.append(yTitle);
  elements.mapSvg.append(axisLayer);

  renderOverlayRouteAndMarkers(cellW, cellH, margin.left, margin.top);
}

function renderMap() {
  elements.mapSvg.replaceChildren();
  if (!state.scan) return;
  if (isImageMapActive()) {
    renderImageGridMap();
    elements.mapEmpty.hidden = true;
    updateBounds();
    return;
  }
  state.imagePlotMetrics = null;
  elements.mapStage.classList.remove('has-image-grid');
  elements.mapStage.style.aspectRatio = '';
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

  renderOverlayRouteAndMarkers(cellW, cellH, 0, 0);
  elements.mapEmpty.hidden = true;
  updateBounds();
}

function updateReadouts() {
  elements.startForm.disabled = !state.scan || state.routing;
  elements.destinationForm.disabled = !state.scan || state.routing;
  elements.routeButton.disabled = !state.scan || !state.origin || !state.target || state.routing;
  elements.routeButton.textContent = state.routing ? 'Finding your route…' : 'Create route animation →';
  const unit = displayUnitForScan();
  document.querySelectorAll('[data-coord-unit]').forEach(tag => { tag.textContent = unit; });
  const imageActive = isImageMapActive();
  elements.adjustImageGrid.hidden = !imageActive;
  elements.downloadGridImage.hidden = !imageActive;
  elements.imageMapToolbar.hidden = !imageActive;
  elements.legendBlocked.hidden = !imageActive;
  if (state.scan?.metadata?.source === 'image-coordinate-grid') {
    elements.startZ.value = '0'; elements.targetZ.value = '0';
    elements.startZ.disabled = true; elements.targetZ.disabled = true;
    elements.startHelp.textContent = `Click the image grid or enter X and Y in ${unit}.`;
    elements.zHelp.textContent = 'Height is not measured from a 2D image; Z stays at 0.';
  } else if (state.scan?.metadata?.elevationAvailable === false) {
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
  const step = cellDimensions(state.scan);
  const relX = point.x - state.scan.origin.x;
  const relY = point.y - state.scan.origin.y;
  let x = Math.floor(relX / step.x);
  let y = Math.floor(relY / step.y);
  if (Math.abs(relX - state.scan.width * step.x) <= 1e-6) x = state.scan.width - 1;
  if (Math.abs(relY - state.scan.height * step.y) <= 1e-6) y = state.scan.height - 1;
  const cell = cellAt(x, y);
  if (!cell?.observed) return null;
  const mapped = absoluteCoordinate(cell);
  const verticalTolerance = Math.max(0.3, step.x, step.y);
  if (state.scan.metadata?.elevationAvailable !== false && Math.abs(mapped.z - point.z) > verticalTolerance) return null;
  return cell;
}

function readCoordinate(fields, label) {
  const raw = fields.map(field => field.value.trim());
  if (raw.some(value => value === '')) return { point: null, error: `Enter the ${label} X, Y and Z values.` };
  const values = raw.map(Number);
  if (!values.every(Number.isFinite)) return { point: null, error: `Use numbers for the ${label} coordinates.` };
  const factor = displayUnitForScan() === 'km' ? 1_000 : 1;
  return { point: { x: values[0] * factor, y: values[1] * factor, z: values[2] }, error: null };
}

function pointInsideBounds(point, label, bounds) {
  const step = cellDimensions(state.scan);
  const isImage = state.scan.metadata?.source === 'image-coordinate-grid';
  const padX = isImage ? 1e-6 : step.x / 2;
  const padY = isImage ? 1e-6 : step.y / 2;
  const padZ = Math.max(step.x, step.y) / 2;
  const unit = displayUnitForScan();
  const fmt = val => unit === 'km' ? `${formatAxisNumber(val, 'km')} km` : `${val.toFixed(1)} m`;
  if (point.x < bounds.x.min - padX || point.x > bounds.x.max + padX) {
    return `The ${label} X coordinate is outside this map. Use ${fmt(bounds.x.min)} to ${fmt(bounds.x.max)}.`;
  }
  if (point.y < bounds.y.min - padY || point.y > bounds.y.max + padY) {
    return `The ${label} Y coordinate is outside this map. Use ${fmt(bounds.y.min)} to ${fmt(bounds.y.max)}.`;
  }
  if (state.scan.metadata?.elevationAvailable !== false && (point.z < bounds.z.min - padZ || point.z > bounds.z.max + padZ)) {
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
  if (origin.blocked) return { origin: null, target: null, error: 'Your starting point is inside a blocked square. Unblock it or choose another location.', field: 'start' };
  const target = cellForMapCoordinate(destination.point);
  if (!target) return { origin, target: null, error: 'That destination is inside the map limits, but no captured point is there. Choose a point on the map.', field: 'destination' };
  if (target.blocked) return { origin, target: null, error: 'That destination square is marked as blocked. Unblock it or pick another cell.', field: 'destination' };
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
    const imageMode = state.scan.metadata?.source === 'image-coordinate-grid';
    const cameraOnly = state.scan.metadata?.elevationAvailable === false;
    const routeText = displayUnitForScan() === 'km' && state.route.distanceMeters >= 1_000
      ? `${(state.route.distanceMeters / 1_000).toFixed(2)} km (${Math.round(state.route.distanceMeters).toLocaleString('en-US')} m)`
      : `${state.route.distanceMeters.toFixed(1)} m`;
    const detail = imageMode
      ? `${routeText} across the ${state.scan.width}×${state.scan.height} image coordinate grid. Height is not measured.`
      : cameraOnly
        ? `${routeText} along the entered 2D trail. Height is not measured.`
        : `${routeText} across connected captured points.`;
    showMessage('Your route animation is ready', detail);
    elements.distanceValue.textContent = displayUnitForScan() === 'km' && state.route.distanceMeters >= 1_000
      ? `${(state.route.distanceMeters / 1_000).toFixed(2)} km`
      : `${state.route.distanceMeters.toFixed(1)} m`;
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
  if (!updateRouteCursor()) renderMap();
}

function playbackDuration() { return Math.min(18_000, Math.max(5_000, (state.route?.distanceMeters ?? 2) * 2_200)); }

function animateRoute(timestamp) {
  if (!state.route) return stopPlayback();
  const progress = Math.min(1, (timestamp - state.animationStart) / playbackDuration());
  state.routeProgress = progress;
  elements.routeProgress.value = String(Math.round(progress * 1000));
  elements.previewReadout.textContent = `${Math.round(progress * 100)}%`;
  if (!updateRouteCursor()) renderMap();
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
  if (state.scan.metadata?.source !== 'image-coordinate-grid') state.mapImage = null;
  state.scan.cellsByKey = new Map(state.scan.cells.map(cell => [cellKey(cell.x, cell.y), cell]));
  state.origin = null; state.target = null;
  clearRoute();
  elements.capturePanel.hidden = true;
  elements.imageGridPanel.hidden = true;
  elements.mapSection.hidden = false;
  elements.mapEmpty.hidden = false;
  elements.mapTitle.textContent = title;
  const imageGrid = state.scan.metadata?.source === 'image-coordinate-grid';
  const phoneTrail = !imageGrid && state.scan.metadata?.elevationAvailable === false;
  const partialLabel = state.scan.metadata?.partial ? ' · partial section' : '';
  const unit = displayUnitForScan();
  const step = cellDimensions(state.scan);
  elements.mapMeta.textContent = imageGrid
    ? `${formatLength(state.scan.width * step.x, unit)} × ${formatLength(state.scan.height * step.y, unit)} coordinate grid (${state.scan.width} × ${state.scan.height} cells). Click the image or enter coordinates below.`
    : phoneTrail
      ? `${state.scan.metadata?.checkpointCount ?? 1} camera checkpoints · 2D trail · height not measured${partialLabel}. Enter where you are, then where you want to go.`
      : `${state.scan.width} × ${state.scan.height} map cells · ${state.scan.cellSize} m resolution${partialLabel}. Enter where you are, then where you want to go.`;
  elements.saveMap.disabled = false;
  for (const field of [elements.startX, elements.startY, elements.startZ, elements.targetX, elements.targetY, elements.targetZ]) field.value = '';
  state.origin = scanAnchor();
  if (state.origin) {
    elements.startX.value = '0'; elements.startY.value = '0'; elements.startZ.value = '0';
  }
  if (phoneTrail || imageGrid) { elements.startZ.value = '0'; elements.targetZ.value = '0'; }
  if (imageGrid) setClickMode('start');
  updateReadouts();
  showMessage('Map ready', imageGrid
    ? 'Click on the image grid (or enter X and Y) to set Start and Destination, then animate the route.'
    : phoneTrail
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

function isImageFile(file) {
  return Boolean(file && (file.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name)));
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image format could not be decoded by your browser. Export it as JPG, PNG, or WebP.'));
    img.src = dataUrl;
  });
}

function setClickMode(mode) {
  state.imageClickMode = mode;
  document.querySelectorAll('.mode-pill').forEach(pill => {
    const active = pill.dataset.clickMode === mode;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-pressed', String(active));
  });
}

function syncAreaUnitLabels(unit) {
  document.querySelectorAll('[data-area-unit]').forEach(el => { el.textContent = unit; });
  elements.areaWidth.min = unit === 'km' ? '0.001' : '1';
  elements.areaWidth.max = unit === 'km' ? '10' : '10000';
  elements.areaHeight.min = elements.areaWidth.min;
  elements.areaHeight.max = elements.areaWidth.max;
}

function clearPresetHighlight() {
  elements.areaPresets.querySelectorAll('.preset-pill').forEach(btn => btn.classList.remove('active'));
}

function syncAspectHeight() {
  if (!elements.matchImageAspect.checked || !state.pendingImage) return;
  const widthVal = Number(elements.areaWidth.value);
  if (!Number.isFinite(widthVal) || widthVal <= 0) return;
  const ratio = state.pendingImage.height / state.pendingImage.width;
  const nextHeight = widthVal * ratio;
  elements.areaHeight.value = elements.areaUnit.value === 'km'
    ? String(Number(nextHeight.toFixed(3)))
    : String(Number(nextHeight.toFixed(2)));
}

function updateGridCalcNote() {
  elements.gridFormError.hidden = true;
  elements.gridFormError.textContent = '';
  const unit = elements.areaUnit.value;
  const rawW = Number(elements.areaWidth.value);
  const rawH = Number(elements.areaHeight.value);
  const divisions = Number(elements.gridDivisions.value);
  try {
    const areaW = toMeters(rawW, unit);
    const areaH = toMeters(rawH, unit);
    if (areaW < MIN_AREA_METERS || areaW > MAX_AREA_METERS || areaH < MIN_AREA_METERS || areaH > MAX_AREA_METERS) {
      throw new Error('Width and height must each be between 1 m and 10 km (10,000 m).');
    }
    const { columns, rows } = computeGridCounts(areaW, areaH, divisions);
    const cellW = areaW / columns;
    const cellH = areaH / rows;
    elements.gridCalcNote.textContent = `${columns} × ${rows} grid · ${formatLength(cellW, unit)} × ${formatLength(cellH, unit)} per square · ${formatLength(areaW, unit)} × ${formatLength(areaH, unit)} total`;
  } catch (error) {
    elements.gridCalcNote.textContent = 'Choose width and height between 1 m and 10 km.';
    if (Number.isFinite(rawW) && Number.isFinite(rawH)) {
      elements.gridFormError.textContent = error.message;
      elements.gridFormError.hidden = false;
    }
  }
}

async function openImageGridSetup(file) {
  if (!file) return;
  if (!isImageFile(file)) throw new Error('Select a valid image file (PNG, JPG, WebP, GIF, or BMP).');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Choose an image smaller than 25 MB.');
  if (state.routing) throw new Error('Wait for the current route calculation to finish before opening another image.');
  if (state.activeScan || state.cameraStream) throw new Error('Finish or close the active camera scan before opening an image.');

  const dataUrl = await readFileAsDataUrl(file);
  const imageElement = await loadImageElement(dataUrl);
  state.pendingImage = {
    dataUrl,
    imageElement,
    width: imageElement.naturalWidth,
    height: imageElement.naturalHeight,
    name: file.name
  };
  elements.imagePreviewImg.src = dataUrl;
  elements.imagePreviewMeta.textContent = `${file.name} · ${imageElement.naturalWidth} × ${imageElement.naturalHeight} px`;
  elements.imageGridSummary.textContent = 'Set the real-world coordinate scale (1 m up to 10 km) to overlay the coordinate grid onto this image.';
  elements.capturePanel.hidden = true;
  elements.imageGridPanel.hidden = false;
  syncAreaUnitLabels(elements.areaUnit.value);
  syncAspectHeight();
  updateGridCalcNote();
  elements.fileStatus.textContent = `Loaded "${file.name}" into the coordinate-grid builder below.`;
  elements.imageGridStatus.textContent = `Image "${file.name}" ready — choose units below to generate the grid.`;
  elements.imageGridPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function submitImageGridForm(event) {
  event.preventDefault();
  if (!state.pendingImage) return;
  elements.gridFormError.hidden = true;
  try {
    const unit = elements.areaUnit.value;
    const areaWidthMeters = toMeters(Number(elements.areaWidth.value), unit);
    const areaHeightMeters = toMeters(Number(elements.areaHeight.value), unit);
    const divisions = Number(elements.gridDivisions.value);
    const refRaw = elements.refElevation.value.trim();
    const referenceElevationMeters = refRaw === '' ? null : Number(refRaw);
    const scan = createImageCoordinateScan({
      imageWidth: state.pendingImage.width,
      imageHeight: state.pendingImage.height,
      areaWidthMeters,
      areaHeightMeters,
      displayUnit: unit,
      divisions,
      filename: state.pendingImage.name,
      referenceElevationMeters
    });
    state.mapImage = state.pendingImage;
    loadScan(scan, 'Image coordinate grid');
    elements.imageGridStatus.textContent = `Coordinate grid created on "${state.mapImage.name}" (${formatLength(areaWidthMeters, unit)} × ${formatLength(areaHeightMeters, unit)}).`;
  } catch (error) {
    elements.gridFormError.textContent = error.message;
    elements.gridFormError.hidden = false;
  }
}

async function downloadAnnotatedGridImage() {
  if (!isImageMapActive() || !state.mapImage?.imageElement) return;
  const img = state.mapImage.imageElement;
  const targetPlotW = Math.max(1200, Math.min(2400, img.naturalWidth));
  const scale = targetPlotW / 760;
  const margin = {
    top: Math.round(30 * scale),
    right: Math.round(24 * scale),
    bottom: Math.round(44 * scale),
    left: Math.round(60 * scale)
  };
  const plotW = targetPlotW;
  const plotH = Math.max(Math.round(260 * scale), Math.min(Math.round(920 * scale), Math.round(plotW * (img.naturalHeight / img.naturalWidth))));
  const canvas = document.createElement('canvas');
  canvas.width = plotW + margin.left + margin.right;
  canvas.height = plotH + margin.top + margin.bottom;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, margin.left, margin.top, plotW, plotH);

  const cellW = plotW / state.scan.width;
  const cellH = plotH / state.scan.height;
  for (const cell of state.scan.cells) {
    if (!cell.blocked) continue;
    ctx.fillStyle = 'rgba(180, 76, 62, 0.46)';
    ctx.fillRect(margin.left + cell.x * cellW, margin.top + (state.scan.height - 1 - cell.y) * cellH, cellW, cellH);
  }

  const xTicks = computeTickIndices(state.scan.width);
  const yTicks = computeTickIndices(state.scan.height);
  const xTickSet = new Set(xTicks);
  const yTickSet = new Set(yTicks);

  for (let col = 1; col < state.scan.width; col += 1) {
    const x = margin.left + col * cellW;
    const major = xTickSet.has(col);
    ctx.beginPath();
    ctx.moveTo(x, margin.top);
    ctx.lineTo(x, margin.top + plotH);
    ctx.strokeStyle = major ? 'rgba(17, 24, 35, 0.45)' : 'rgba(17, 24, 35, 0.24)';
    ctx.lineWidth = (major ? 2.2 : 1.3) * scale;
    ctx.stroke();
    ctx.strokeStyle = major ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.48)';
    ctx.lineWidth = (major ? 1.1 : 0.7) * scale;
    ctx.stroke();
  }
  for (let row = 1; row < state.scan.height; row += 1) {
    const y = margin.top + (state.scan.height - row) * cellH;
    const major = yTickSet.has(row);
    ctx.beginPath();
    ctx.moveTo(margin.left, y);
    ctx.lineTo(margin.left + plotW, y);
    ctx.strokeStyle = major ? 'rgba(17, 24, 35, 0.45)' : 'rgba(17, 24, 35, 0.24)';
    ctx.lineWidth = (major ? 2.2 : 1.3) * scale;
    ctx.stroke();
    ctx.strokeStyle = major ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.48)';
    ctx.lineWidth = (major ? 1.1 : 0.7) * scale;
    ctx.stroke();
  }

  ctx.strokeStyle = '#253244';
  ctx.lineWidth = 1.2 * scale;
  ctx.strokeRect(margin.left, margin.top, plotW, plotH);

  const unit = displayUnitForScan();
  const step = cellDimensions(state.scan);
  const refElev = state.scan.metadata?.referenceElevationMeters;
  const elevText = Number.isFinite(refElev) ? ` · REF ${refElev.toLocaleString('en-US')} m` : '';
  const cellLabel = Math.abs(step.x - step.y) < 1e-6
    ? `${formatLength(step.x, unit)}/cell`
    : `${formatLength(step.x, unit)}×${formatLength(step.y, unit)}/cell`;
  ctx.fillStyle = '#33435a';
  ctx.font = `${Math.round(9 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`AREA ${formatLength(state.scan.width * step.x, unit)} × ${formatLength(state.scan.height * step.y, unit)} · ${state.scan.width}×${state.scan.height} GRID (${cellLabel})${elevText}`, margin.left, Math.round(19 * scale));

  ctx.fillStyle = '#2b3849';
  ctx.font = `${Math.round(9.5 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  for (const col of xTicks) {
    const x = margin.left + col * cellW;
    const y = margin.top + plotH;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 5 * scale);
    ctx.strokeStyle = '#3b4a5e';
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    ctx.textAlign = col === 0 ? 'left' : col === state.scan.width ? 'right' : 'center';
    const txt = col === state.scan.width ? `${formatAxisNumber(col * step.x, unit)} ${unit}` : formatAxisNumber(col * step.x, unit);
    ctx.fillText(txt, x, y + 17 * scale);
  }
  ctx.fillStyle = '#4a596e';
  ctx.font = `${Math.round(8.5 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(`X · RIGHT (${unit.toUpperCase()}) →`, margin.left + plotW / 2, margin.top + plotH + 34 * scale);

  ctx.fillStyle = '#2b3849';
  ctx.font = `${Math.round(9.5 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'right';
  for (const row of yTicks) {
    const x = margin.left;
    const y = margin.top + (state.scan.height - row) * cellH;
    ctx.beginPath();
    ctx.moveTo(x - 5 * scale, y);
    ctx.lineTo(x, y);
    ctx.strokeStyle = '#3b4a5e';
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    const txt = row === state.scan.height ? `${formatAxisNumber(row * step.y, unit)} ${unit}` : formatAxisNumber(row * step.y, unit);
    ctx.fillText(txt, x - 9 * scale, y + 3 * scale);
  }
  ctx.save();
  ctx.translate(15 * scale, margin.top + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#4a596e';
  ctx.font = `${Math.round(8.5 * scale)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(`Y · FORWARD (${unit.toUpperCase()}) →`, 0, 0);
  ctx.restore();

  if (state.route?.cells.length > 1) {
    ctx.beginPath();
    state.route.cells.forEach((cell, index) => {
      const px = margin.left + cell.x * cellW + cellW / 2;
      const py = margin.top + (state.scan.height - 1 - cell.y) * cellH + cellH / 2;
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 6 * scale;
    ctx.stroke();
    ctx.strokeStyle = '#718ed6';
    ctx.lineWidth = 3.5 * scale;
    ctx.stroke();
  }
  for (const [cell, color] of [[state.origin, '#5880d0'], [state.target, '#d79377']]) {
    if (!cell) continue;
    const cx = margin.left + cell.x * cellW + cellW / 2;
    const cy = margin.top + (state.scan.height - 1 - cell.y) * cellH + cellH / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 7 * scale, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5 * scale;
    ctx.stroke();
  }

  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const baseName = (state.mapImage.name || 'coordinate-area').replace(/\.[^.]+$/, '');
  const outName = `${baseName}-coordinate-grid.png`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = outName;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function svgRatioFromPointerEvent(event) {
  if (!isImageMapActive() || !state.imagePlotMetrics) return null;
  const rect = elements.mapSvg.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const { margin, plotW, plotH, svgW, svgH } = state.imagePlotMetrics;
  const svgX = ((event.clientX - rect.left) / rect.width) * svgW;
  const svgY = ((event.clientY - rect.top) / rect.height) * svgH;
  const rx = (svgX - margin.left) / plotW;
  const ry = (svgY - margin.top) / plotH;
  if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return null;
  return { rx, ry };
}

function formatInputCoordinate(meters, unit) {
  const val = fromMeters(meters, unit);
  return unit === 'km' ? String(Number(val.toFixed(3))) : String(Number(val.toFixed(2)));
}

function handleImageMapPointerMove(event) {
  const ratios = svgRatioFromPointerEvent(event);
  if (!ratios) return;
  const hit = imageCoordinateFromRatio(state.scan, ratios.rx, ratios.ry);
  if (!hit) return;
  const unit = displayUnitForScan();
  elements.cursorReadout.textContent = `X ${formatLength(hit.xMeters, unit)} · Y ${formatLength(hit.yMeters, unit)} (Cell ${hit.col + 1}, ${hit.row + 1})`;
}

function handleImageMapClick(event) {
  if (state.routing) return;
  const ratios = svgRatioFromPointerEvent(event);
  if (!ratios) return;
  const hit = imageCoordinateFromRatio(state.scan, ratios.rx, ratios.ry);
  if (!hit) return;
  const cell = cellAt(hit.col, hit.row);
  if (!cell) return;

  if (state.imageClickMode === 'block') {
    cell.blocked = !cell.blocked;
    cell.walkable = !cell.blocked;
    clearRoute();
    const coord = coordinateForCell(state.scan, cell);
    const unit = displayUnitForScan();
    if (state.origin && state.origin.x === cell.x && state.origin.y === cell.y && cell.blocked) state.origin = null;
    if (state.target && state.target.x === cell.x && state.target.y === cell.y && cell.blocked) state.target = null;
    updateReadouts();
    showMessage(cell.blocked ? 'Obstacle marked' : 'Obstacle cleared', `Cell (${hit.col + 1}, ${hit.row + 1}) at X ${formatLength(coord.x, unit)}, Y ${formatLength(coord.y, unit)} is now ${cell.blocked ? 'blocked' : 'open'}.`);
    renderMap();
    return;
  }

  if (cell.blocked) {
    showMessage('Blocked square', 'That square is marked as an obstacle. Unblock it or click another square.', true);
    return;
  }

  const unit = displayUnitForScan();
  const center = coordinateForCell(state.scan, cell);
  if (state.imageClickMode === 'start') {
    elements.startX.value = formatInputCoordinate(center.x, unit);
    elements.startY.value = formatInputCoordinate(center.y, unit);
    elements.startZ.value = '0';
    onCoordinateInput();
    if (!elements.targetX.value.trim() || !elements.targetY.value.trim()) setClickMode('target');
  } else {
    elements.targetX.value = formatInputCoordinate(center.x, unit);
    elements.targetY.value = formatInputCoordinate(center.y, unit);
    elements.targetZ.value = '0';
    onCoordinateInput();
  }
}

async function importScan(file) {
  if (!file) return;
  const filename = file.name.toLowerCase();
  if (isImageFile(file)) {
    await openImageGridSetup(file);
    return;
  }
  if (/\.(mp4|mov|mkv|avi|webm|bag|db3|laz)$/.test(filename)) {
    if (filename.endsWith('.laz')) throw new Error('Compressed LAZ is not supported yet. Export the point cloud as uncompressed LAS or PLY.');
    throw new Error('Video and raw sensor container files do not have a depth-stream reader yet. Upload an area photograph to create a 1 m–10 km coordinate grid, or export LAS/PLY point clouds.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a supported scan smaller than 10 MB.');
  if (state.routing) throw new Error('Wait for the current route calculation to finish before opening another scan.');
  if (state.activeScan || state.cameraStream) throw new Error('Finish or save the camera scan before opening another map.');
  state.mapImage = null;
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
    if (!/\.(xyz|csv|txt)$/i.test(file.name)) throw new Error('Unsupported scan file. Choose an area image, Coordinate JSON, uncompressed LAS, PLY, XYZ, CSV, or TXT.');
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
  catch (error) { elements.fileStatus.textContent = error.message || 'This file could not be read.'; }
  event.target.value = '';
});
elements.imageGridFile.addEventListener('change', async event => {
  try { await openImageGridSetup(event.target.files?.[0]); }
  catch (error) { elements.imageGridStatus.textContent = error.message || 'This image could not be read.'; }
  event.target.value = '';
});
elements.closeImageGrid.addEventListener('click', () => {
  elements.imageGridPanel.hidden = true;
});
elements.areaPresets.addEventListener('click', event => {
  const button = event.target.closest('.preset-pill');
  if (!button) return;
  const { width, height, unit } = button.dataset;
  elements.areaUnit.value = unit;
  syncAreaUnitLabels(unit);
  elements.areaWidth.value = width;
  elements.areaHeight.value = height;
  elements.matchImageAspect.checked = false;
  clearPresetHighlight();
  button.classList.add('active');
  updateGridCalcNote();
});
elements.areaUnit.addEventListener('change', () => {
  const unit = elements.areaUnit.value;
  const w = Number(elements.areaWidth.value);
  const h = Number(elements.areaHeight.value);
  if (Number.isFinite(w) && w > 0) {
    elements.areaWidth.value = unit === 'km' ? String(Number((w / 1_000).toFixed(4))) : String(Number((w * 1_000).toFixed(2)));
  }
  if (Number.isFinite(h) && h > 0) {
    elements.areaHeight.value = unit === 'km' ? String(Number((h / 1_000).toFixed(4))) : String(Number((h * 1_000).toFixed(2)));
  }
  syncAreaUnitLabels(unit);
  clearPresetHighlight();
  updateGridCalcNote();
});
elements.areaWidth.addEventListener('input', () => {
  clearPresetHighlight();
  syncAspectHeight();
  updateGridCalcNote();
});
elements.areaHeight.addEventListener('input', () => {
  clearPresetHighlight();
  elements.matchImageAspect.checked = false;
  updateGridCalcNote();
});
elements.gridDivisions.addEventListener('change', updateGridCalcNote);
elements.matchImageAspect.addEventListener('change', () => {
  clearPresetHighlight();
  syncAspectHeight();
  updateGridCalcNote();
});
elements.imageGridForm.addEventListener('submit', submitImageGridForm);
elements.adjustImageGrid.addEventListener('click', () => {
  if (!state.mapImage) return;
  state.pendingImage = state.mapImage;
  elements.imagePreviewImg.src = state.pendingImage.dataUrl;
  elements.imagePreviewMeta.textContent = `${state.pendingImage.name} · ${state.pendingImage.width} × ${state.pendingImage.height} px`;
  updateGridCalcNote();
  elements.imageGridPanel.hidden = false;
  elements.imageGridPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
elements.downloadGridImage.addEventListener('click', downloadAnnotatedGridImage);
document.querySelectorAll('.mode-pill').forEach(pill => pill.addEventListener('click', () => setClickMode(pill.dataset.clickMode)));
elements.mapSvg.addEventListener('pointermove', handleImageMapPointerMove);
elements.mapSvg.addEventListener('click', handleImageMapClick);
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
