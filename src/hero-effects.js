const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function initCursorNetwork(surface, canvas, tiltTarget, finePointer) {
  const context = canvas?.getContext('2d');
  if (!surface || !canvas || !tiltTarget || !context) return;

  let width = 0;
  let height = 0;
  let columns = 0;
  let rows = 0;
  let nodes = [];
  let pointer = { x: 0, y: 0, active: false };
  let drawFrame = 0;
  let tiltFrame = 0;
  let pointerSurfaceRect = null;
  const tilt = { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0 };

  function animateTilt() {
    tiltFrame = 0;
    tilt.x += (tilt.targetX - tilt.x) * .22;
    tilt.y += (tilt.targetY - tilt.y) * .22;
    tilt.z += (tilt.targetZ - tilt.z) * .22;

    tiltTarget.style.setProperty('--tilt-x', `${tilt.x.toFixed(2)}deg`);
    tiltTarget.style.setProperty('--tilt-y', `${tilt.y.toFixed(2)}deg`);
    tiltTarget.style.setProperty('--tilt-z', `${tilt.z.toFixed(2)}px`);

    const remaining = Math.abs(tilt.targetX - tilt.x) + Math.abs(tilt.targetY - tilt.y) + Math.abs(tilt.targetZ - tilt.z);
    if (remaining > .04) tiltFrame = requestAnimationFrame(animateTilt);
    else {
      tilt.x = tilt.targetX;
      tilt.y = tilt.targetY;
      tilt.z = tilt.targetZ;
      tiltTarget.style.setProperty('--tilt-x', `${tilt.x.toFixed(2)}deg`);
      tiltTarget.style.setProperty('--tilt-y', `${tilt.y.toFixed(2)}deg`);
      tiltTarget.style.setProperty('--tilt-z', `${tilt.z.toFixed(2)}px`);
    }
  }

  function scheduleTilt() {
    if (!tiltFrame) tiltFrame = requestAnimationFrame(animateTilt);
  }

  function draw() {
    drawFrame = 0;
    context.clearRect(0, 0, width, height);
    const radius = Math.max(90, Math.min(160, Math.min(width, height) * .56));
    if (pointer.active) {
      const bloom = context.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, radius);
      bloom.addColorStop(0, 'rgba(111, 166, 235, .27)');
      bloom.addColorStop(.4, 'rgba(166, 143, 220, .19)');
      bloom.addColorStop(.72, 'rgba(226, 165, 145, .08)');
      bloom.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = bloom;
      context.fillRect(0, 0, width, height);
    }

    const influenceAt = (x, y) => {
      if (!pointer.active) return 0;
      const influence = clamp(1 - Math.hypot(x - pointer.x, y - pointer.y) / radius, 0, 1);
      return influence * influence * (3 - 2 * influence);
    };

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const index = row * columns + column;
        const point = nodes[index];
        const neighbors = [nodes[index + 1], nodes[index + columns], nodes[index + columns + 1], nodes[index + columns - 1]];
        for (let offset = 0; offset < neighbors.length; offset += 1) {
          const neighbor = neighbors[offset];
          if (!neighbor) continue;
          if (offset === 0 && column + 1 >= columns) continue;
          if ((offset === 1 || offset === 2 || offset === 3) && row + 1 >= rows) continue;
          if ((offset === 2 && column + 1 >= columns) || (offset === 3 && column === 0)) continue;
          if (Math.hypot(neighbor.x - point.x, neighbor.y - point.y) > 52) continue;
          const influence = influenceAt((point.x + neighbor.x) / 2, (point.y + neighbor.y) / 2);
          context.beginPath();
          context.moveTo(point.x, point.y);
          context.lineTo(neighbor.x, neighbor.y);
          context.lineWidth = .7 + influence * .55;
          context.strokeStyle = influence > .02
            ? `rgba(${Math.round(111 + influence * 55)}, ${Math.round(133 + influence * 10)}, ${Math.round(177 + influence * 22)}, ${.07 + influence * .34})`
            : 'rgba(104, 116, 132, .075)';
          context.stroke();
        }
      }
    }

    for (const point of nodes) {
      const influence = influenceAt(point.x, point.y);
      context.beginPath();
      context.arc(point.x, point.y, 1.05 + influence * 1.25, 0, Math.PI * 2);
      context.fillStyle = influence > .02
        ? `rgba(111, 137, 201, ${.2 + influence * .64})`
        : 'rgba(91, 104, 121, .2)';
      context.fill();
    }
  }

  function scheduleDraw() {
    if (!drawFrame) drawFrame = requestAnimationFrame(draw);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const spacing = 27;
    columns = Math.ceil(width / spacing) + 1;
    rows = Math.ceil(height / spacing) + 1;
    nodes = Array.from({ length: rows * columns }, (_, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      return { x: Math.min(width, column * spacing + (row % 2 ? spacing / 2 : 0)), y: Math.min(height, row * spacing) };
    });
    draw();
  }

  if (finePointer.matches) {
    surface.addEventListener('pointerenter', () => {
      pointerSurfaceRect = surface.getBoundingClientRect();
    });
    surface.addEventListener('pointermove', event => {
      pointerSurfaceRect ??= surface.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      pointer = { x: event.clientX - canvasRect.left, y: event.clientY - canvasRect.top, active: true };
      const normalizedX = clamp(((event.clientX - pointerSurfaceRect.left) / pointerSurfaceRect.width) * 2 - 1, -1, 1);
      const normalizedY = clamp(((event.clientY - pointerSurfaceRect.top) / pointerSurfaceRect.height) * 2 - 1, -1, 1);
      tilt.targetX = -normalizedY * 5.5;
      tilt.targetY = normalizedX * 6.5;
      tilt.targetZ = -Math.hypot(normalizedX, normalizedY) * 4.5;
      surface.classList.add('is-hovering');
      scheduleTilt();
      scheduleDraw();
    });
    surface.addEventListener('pointerleave', () => {
      pointer.active = false;
      pointerSurfaceRect = null;
      tilt.targetX = 0;
      tilt.targetY = 0;
      tilt.targetZ = 0;
      surface.classList.remove('is-hovering');
      scheduleTilt();
      if (drawFrame) cancelAnimationFrame(drawFrame);
      drawFrame = 0;
      draw();
    });
  }

  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(surface);
  else window.addEventListener('resize', resize);
  resize();
}

export function initHeroEffects() {
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  initCursorNetwork(document.querySelector('.hero-graphic'), document.querySelector('#heroNetwork'), document.querySelector('.hero-graphic-card'), finePointer);
  initCursorNetwork(document.querySelector('.story-art'), document.querySelector('#storyNetwork'), document.querySelector('.story-art-surface'), finePointer);
}
