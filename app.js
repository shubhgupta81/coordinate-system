(() => {
  'use strict';

  const COLS = 24;
  const ROWS = 16;
  const CELL_METERS = 1;
  const svg = document.querySelector('#mapSvg');
  const originValue = document.querySelector('#originValue');
  const targetValue = document.querySelector('#targetValue');
  const targetXInput = document.querySelector('#targetX');
  const targetYInput = document.querySelector('#targetY');
  const inputHint = document.querySelector('#inputHint');
  const routeResult = document.querySelector('#routeResult');
  const modeHint = document.querySelector('#modeHint');
  const moveDirection = document.querySelector('#moveDirection');
  const moveDistance = document.querySelector('#moveDistance');
  const routeMeters = document.querySelector('#routeMeters');
  const heightDelta = document.querySelector('#heightDelta');
  const gridSteps = document.querySelector('#gridSteps');
  const NS = 'http://www.w3.org/2000/svg';
  const modeCopy = {
    origin: 'Click a grid cell to set the origin.',
    target: 'Click a grid cell to choose the destination.',
    obstacle: 'Click cells to toggle blocked terrain.'
  };

  let terrain;
  let blocked;
  let origin;
  let target;
  let mode = 'origin';
  let route = [];
  let routeLength = 0;

  function elevationAt(x, y) {
    const h = 3.2 * Math.sin(x * 0.32) + 2.4 * Math.cos(y * 0.38) + 1.1 * Math.sin((x + y) * 0.21);
    return Math.round(h * 10) / 10;
  }

  function cellId(x, y) { return `${x},${y}`; }
  function sameCell(a, b) { return a.x === b.x && a.y === b.y; }

  function reset() {
    terrain = Array.from({ length: ROWS }, (_, row) => {
      const y = ROWS - 1 - row;
      return Array.from({ length: COLS }, (_, x) => elevationAt(x, y));
    });
    blocked = new Set();
    [[5, 13], [6, 13], [7, 13], [8, 13], [8, 12], [8, 11], [13, 9], [14, 9], [15, 9], [16, 9], [16, 8], [16, 7], [19, 4], [20, 4], [20, 5], [3, 5], [4, 5], [4, 6]].forEach(([x, y]) => blocked.add(cellId(x, y)));
    origin = { x: 2, y: 2 };
    target = { x: 20, y: 13 };
    setMode('origin');
    calculateRoute();
  }

  function setMode(nextMode) {
    mode = nextMode;
    document.querySelectorAll('.mode-button').forEach(button => {
      const selected = button.dataset.mode === mode;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    modeHint.textContent = modeCopy[mode];
  }

  function coords(cell) {
    return {
      x: (cell.x - origin.x) * CELL_METERS,
      y: (cell.y - origin.y) * CELL_METERS,
      z: Math.round((terrain[ROWS - 1 - cell.y][cell.x] - terrain[ROWS - 1 - origin.y][origin.x]) * 10) / 10
    };
  }

  function formatCoords(cell) {
    const p = coords(cell);
    return `(${p.x}, ${p.y}, ${p.z})`;
  }

  function neighbors(cell) {
    const result = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const x = cell.x + dx;
        const y = cell.y + dy;
        if (x < 0 || x >= COLS || y < 0 || y >= ROWS || blocked.has(cellId(x, y))) continue;
        // Do not allow diagonal movement to slip between two blocked cells.
        if (dx !== 0 && dy !== 0 && (blocked.has(cellId(cell.x + dx, cell.y)) || blocked.has(cellId(cell.x, cell.y + dy)))) continue;
        result.push({ x, y });
      }
    }
    return result;
  }

  function edgeCost(a, b) {
    const dz = terrain[ROWS - 1 - b.y][b.x] - terrain[ROWS - 1 - a.y][a.x];
    return Math.hypot(b.x - a.x, b.y - a.y, dz);
  }

  function heuristic(a, b) {
    const dz = terrain[ROWS - 1 - b.y][b.x] - terrain[ROWS - 1 - a.y][a.x];
    return Math.hypot(b.x - a.x, b.y - a.y, dz);
  }

  function findPath(start, end) {
    if (blocked.has(cellId(end.x, end.y))) return [];
    const startKey = cellId(start.x, start.y);
    const endKey = cellId(end.x, end.y);
    const open = new Map([[startKey, { ...start, f: heuristic(start, end) }]]);
    const cameFrom = new Map();
    const gScore = new Map([[startKey, 0]]);
    const closed = new Set();

    while (open.size) {
      let currentKey;
      let current;
      for (const [key, item] of open) {
        if (!current || item.f < current.f) { current = item; currentKey = key; }
      }
      if (currentKey === endKey) {
        const path = [end];
        let key = endKey;
        while (cameFrom.has(key)) {
          key = cameFrom.get(key);
          const [x, y] = key.split(',').map(Number);
          path.unshift({ x, y });
        }
        return path;
      }
      open.delete(currentKey);
      closed.add(currentKey);
      for (const next of neighbors(current)) {
        const nextKey = cellId(next.x, next.y);
        if (closed.has(nextKey)) continue;
        const tentative = gScore.get(currentKey) + edgeCost(current, next);
        if (tentative >= (gScore.get(nextKey) ?? Infinity)) continue;
        cameFrom.set(nextKey, currentKey);
        gScore.set(nextKey, tentative);
        open.set(nextKey, { ...next, f: tentative + heuristic(next, end) });
      }
    }
    return [];
  }

  function calculateRoute() {
    route = findPath(origin, target);
    routeLength = 0;
    for (let i = 1; i < route.length; i += 1) routeLength += edgeCost(route[i - 1], route[i]);
    updateReadout();
    renderMap();
  }

  function updateReadout() {
    originValue.innerHTML = `${formatCoords(origin)} <small>m</small>`;
    targetValue.innerHTML = `${formatCoords(target)} <small>m</small>`;
    const targetCoords = coords(target);
    targetXInput.value = String(targetCoords.x);
    targetYInput.value = String(targetCoords.y);
    inputHint.textContent = `Enter whole meters within this ${COLS} × ${ROWS} m sample map, or select a cell.`;
    inputHint.classList.remove('input-error');
    routeResult.classList.toggle('error', route.length === 0);
    const verticalChange = coords(target).z;
    heightDelta.textContent = `${verticalChange > 0 ? '+' : ''}${verticalChange.toFixed(1)} m`;
    if (!route.length) {
      routeMeters.textContent = '—';
      gridSteps.textContent = '—';
      routeResult.innerHTML = '<div class="result-mark">!</div><div><strong>No traversable route</strong><p>Choose another destination or remove an obstacle.</p></div>';
      moveDirection.textContent = '—';
      moveDistance.textContent = 'No route from this origin';
      return;
    }
    routeMeters.textContent = `${routeLength.toFixed(1)} m`;
    gridSteps.textContent = String(Math.max(0, route.length - 1));
    routeResult.innerHTML = `<div class="result-mark">↗</div><div><strong>Route calculated · ${routeLength.toFixed(1)} m</strong><p>${Math.max(0, route.length - 1)} grid moves · blocked cells avoided</p></div>`;
    const first = route[1];
    if (!first) {
      moveDirection.textContent = 'ARRIVED';
      moveDistance.textContent = 'Origin and destination match';
      return;
    }
    const dx = first.x - origin.x;
    const dy = first.y - origin.y;
    moveDirection.textContent = `${dx > 0 ? '+X' : dx < 0 ? '−X' : '·'} / ${dy > 0 ? '+Y' : dy < 0 ? '−Y' : '·'}`;
    moveDistance.textContent = `${edgeCost(origin, first).toFixed(1)} m to first waypoint`;
  }

  function svgEl(tag, attributes = {}) {
    const element = document.createElementNS(NS, tag);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    return element;
  }

  function colorFor(elevation, min, max) {
    const t = (elevation - min) / (max - min || 1);
    const low = [48, 73, 57];
    const high = [165, 143, 101];
    const mid = [102, 128, 92];
    const u = t < 0.55 ? t / 0.55 : (t - 0.55) / 0.45;
    const from = t < 0.55 ? low : mid;
    const to = t < 0.55 ? mid : high;
    return `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * u)).join(',')})`;
  }

  function renderMap() {
    const width = 720;
    const height = 480;
    const cellW = width / COLS;
    const cellH = height / ROWS;
    const all = terrain.flat();
    const min = Math.min(...all);
    const max = Math.max(...all);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren();

    const backdrop = svgEl('rect', { x: 0, y: 0, width, height, fill: '#20372d' });
    svg.append(backdrop);
    const cellsGroup = svgEl('g', { 'aria-label': 'Map cells' });
    for (let row = 0; row < ROWS; row += 1) {
      for (let x = 0; x < COLS; x += 1) {
        const y = ROWS - 1 - row;
        const key = cellId(x, y);
        const isBlocked = blocked.has(key);
        const rect = svgEl('rect', {
          x: x * cellW + 1, y: row * cellH + 1, width: cellW - 2, height: cellH - 2,
          rx: 1, fill: isBlocked ? '#1b2420' : colorFor(terrain[row][x], min, max),
          class: `map-cell${isBlocked ? ' blocked' : ''}`, tabindex: '0', role: 'button',
          'aria-label': `${isBlocked ? 'Blocked cell' : 'Terrain cell'}, coordinate ${formatCoords({ x, y })}; click to ${mode}`
        });
        rect.dataset.x = String(x);
        rect.dataset.y = String(y);
        rect.addEventListener('click', onCellClick);
        rect.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onCellClick({ currentTarget: rect }); }
        });
        cellsGroup.append(rect);
        if (isBlocked) {
          const inset = svgEl('path', { d: `M${x * cellW + 9} ${row * cellH + 9}l12 12m0-12-12 12`, class: 'map-block-x' });
          cellsGroup.append(inset);
        }
      }
    }
    svg.append(cellsGroup);

    // Subtle contour lines imply elevation without suggesting a measured real-world surface.
    const contours = svgEl('g', { 'aria-hidden': 'true' });
    for (let r = 2; r < ROWS; r += 4) {
      let d = '';
      for (let x = 0; x < COLS; x += 1) {
        const row = ROWS - 1 - r;
        const offset = Math.sin(x * 0.45 + r) * 11 + Math.cos(x * 0.19 - r) * 6;
        const px = x * cellW + cellW / 2;
        const py = r * cellH + cellH / 2 + offset;
        d += `${x === 0 ? 'M' : 'L'}${px} ${py} `;
      }
      contours.append(svgEl('path', { d, class: 'map-contour' }));
    }
    svg.append(contours);

    const grid = svgEl('g', { 'aria-hidden': 'true' });
    for (let x = 1; x < COLS; x += 1) grid.append(svgEl('path', { d: `M${x * cellW} 0V${height}`, class: 'map-gridline' }));
    for (let y = 1; y < ROWS; y += 1) grid.append(svgEl('path', { d: `M0 ${y * cellH}H${width}`, class: 'map-gridline' }));
    svg.append(grid);

    const ox = origin.x * cellW + cellW / 2;
    const oy = (ROWS - 1 - origin.y) * cellH + cellH / 2;
    const tx = target.x * cellW + cellW / 2;
    const ty = (ROWS - 1 - target.y) * cellH + cellH / 2;
    const refs = svgEl('g', { 'aria-label': 'Coordinate reference lines from origin to destination' });
    refs.append(svgEl('path', { d: `M${ox} ${oy}H${tx}`, class: 'map-reference-line reference-x' }));
    refs.append(svgEl('path', { d: `M${tx} ${oy}V${ty}`, class: 'map-reference-line reference-y' }));
    refs.append(svgEl('circle', { cx: tx, cy: oy, r: 3, class: 'reference-corner' }));
    const point = coords(target);
    const xLabel = svgEl('text', { x: (ox + tx) / 2, y: oy + (ty < oy ? 15 : -8), class: 'reference-label reference-label-x', 'text-anchor': 'middle' });
    xLabel.textContent = `ΔX ${point.x} m`;
    const yLabel = svgEl('text', { x: tx + (tx < ox ? -7 : 7), y: (oy + ty) / 2, class: 'reference-label reference-label-y', 'text-anchor': tx < ox ? 'end' : 'start' });
    yLabel.textContent = `ΔY ${point.y} m`;
    refs.append(xLabel, yLabel);
    svg.append(refs);

    if (route.length > 1) {
      const pathD = route.map((point, index) => `${index ? 'L' : 'M'}${point.x * cellW + cellW / 2} ${(ROWS - 1 - point.y) * cellH + cellH / 2}`).join(' ');
      svg.append(svgEl('path', { d: pathD, class: 'map-route', 'aria-label': 'Calculated route' }));
    }
    addMarker(origin, 'origin', cellW, cellH);
    addMarker(target, 'target', cellW, cellH);
  }

  function addMarker(point, type, cellW, cellH) {
    const cx = point.x * cellW + cellW / 2;
    const cy = (ROWS - 1 - point.y) * cellH + cellH / 2;
    const group = svgEl('g', { 'aria-label': `${type === 'origin' ? 'Origin' : 'Destination'} at ${formatCoords(point)}` });
    group.append(svgEl('circle', { cx, cy, r: 13, class: 'map-marker-halo' }));
    group.append(svgEl('circle', { cx, cy, r: 5, class: type === 'origin' ? 'map-marker-origin' : 'map-marker-target' }));
    const label = svgEl('text', { x: cx + 9, y: cy - 8, class: 'map-label' });
    label.textContent = type === 'origin' ? 'ORIGIN' : 'DESTINATION';
    group.append(label);
    svg.append(group);
  }

  function onCellClick(event) {
    const x = Number(event.currentTarget.dataset.x);
    const y = Number(event.currentTarget.dataset.y);
    const point = { x, y };
    if (mode === 'origin') {
      origin = point;
      if (blocked.has(cellId(x, y))) blocked.delete(cellId(x, y));
    } else if (mode === 'target') {
      target = point;
      if (blocked.has(cellId(x, y))) blocked.delete(cellId(x, y));
    } else {
      if (sameCell(point, origin) || sameCell(point, target)) return;
      const key = cellId(x, y);
      if (blocked.has(key)) blocked.delete(key); else blocked.add(key);
    }
    calculateRoute();
  }

  function applyTargetInputs() {
    const x = Number(targetXInput.value);
    const y = Number(targetYInput.value);
    const mapX = origin.x + x;
    const mapY = origin.y + y;
    if (!Number.isInteger(x) || !Number.isInteger(y) || mapX < 0 || mapX >= COLS || mapY < 0 || mapY >= ROWS) {
      inputHint.textContent = 'Use whole-meter coordinates that fall inside the sample map.';
      inputHint.classList.add('input-error');
      return;
    }
    target = { x: mapX, y: mapY };
    calculateRoute();
  }

  document.querySelectorAll('.mode-button').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
  document.querySelector('#findRoute').addEventListener('click', calculateRoute);
  document.querySelector('#resetMap').addEventListener('click', reset);
  targetXInput.addEventListener('change', applyTargetInputs);
  targetYInput.addEventListener('change', applyTargetInputs);
  reset();
})();
