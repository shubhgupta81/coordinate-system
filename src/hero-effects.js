const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function initHeroEffects() {
  const aurora = document.querySelector('#thinkingAurora');
  const auroraToggle = document.querySelector('#auroraToggle');
  const auroraToggleLabel = document.querySelector('#auroraToggleLabel');
  if (aurora) {
    const setAuroraActive = active => {
      const isActive = Boolean(active);
      aurora.classList.toggle('is-thinking', isActive);
      auroraToggle?.setAttribute('aria-pressed', String(isActive));
      auroraToggle?.setAttribute('aria-label', isActive ? 'Turn off thinking glow' : 'Turn on thinking glow');
      if (auroraToggleLabel) auroraToggleLabel.textContent = isActive ? 'Thinking glow' : 'Glow paused';
    };
    window.setAuroraActive = setAuroraActive;
    auroraToggle?.addEventListener('click', () => setAuroraActive(!aurora.classList.contains('is-thinking')));
  }

  const graphic = document.querySelector('.hero-graphic');
  const canvas = document.querySelector('#heroNetwork');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const context = canvas?.getContext('2d');
  if (!graphic || !canvas || !context) return;

  let width = 0;
  let height = 0;
  let columns = 0;
  let rows = 0;
  let nodes = [];
  let pointer = { x: 0, y: 0, active: false };
  let animationFrame = 0;

  function scheduleDraw() {
    if (animationFrame || reducedMotion.matches) return;
    animationFrame = requestAnimationFrame(draw);
  }

  function draw() {
    animationFrame = 0;
    context.clearRect(0, 0, width, height);

    if (pointer.active) {
      const bloom = context.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 174);
      bloom.addColorStop(0, 'rgba(111, 166, 235, .22)');
      bloom.addColorStop(.42, 'rgba(166, 143, 220, .13)');
      bloom.addColorStop(.76, 'rgba(226, 165, 145, .045)');
      bloom.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = bloom;
      context.fillRect(0, 0, width, height);
    }

    const nearby = (x, y) => {
      if (!pointer.active) return 0;
      const distance = Math.hypot(x - pointer.x, y - pointer.y);
      const influence = clamp(1 - distance / 148, 0, 1);
      return influence * influence * (3 - 2 * influence);
    };

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const index = row * columns + column;
        const point = nodes[index];
        const next = [nodes[index + 1], nodes[index + columns], nodes[index + columns + 1], nodes[index + columns - 1]];
        for (let offset = 0; offset < next.length; offset += 1) {
          const neighbor = next[offset];
          if (!neighbor) continue;
          const sameRow = offset === 0;
          const below = offset === 1 || offset === 2;
          if ((sameRow && column + 1 >= columns) || (below && row + 1 >= rows) || (offset === 3 && (column === 0 || row + 1 >= rows))) continue;
          if (offset === 2 && column + 1 >= columns) continue;
          const distance = Math.hypot(neighbor.x - point.x, neighbor.y - point.y);
          if (distance > 52) continue;
          const influence = nearby((point.x + neighbor.x) / 2, (point.y + neighbor.y) / 2);
          context.beginPath();
          context.moveTo(point.x, point.y);
          context.lineTo(neighbor.x, neighbor.y);
          context.lineWidth = .7 + influence * .55;
          context.strokeStyle = influence > .02
            ? `rgba(${Math.round(119 + influence * 64)}, ${Math.round(139 + influence * 20)}, ${Math.round(164 + influence * 35)}, ${.055 + influence * .3})`
            : 'rgba(104, 116, 132, .075)';
          context.stroke();
        }
      }
    }

    for (const point of nodes) {
      const influence = nearby(point.x, point.y);
      context.beginPath();
      context.arc(point.x, point.y, 1.05 + influence * 1.25, 0, Math.PI * 2);
      context.fillStyle = influence > .02
        ? `rgba(115, 139, 205, ${.19 + influence * .6})`
        : 'rgba(91, 104, 121, .2)';
      context.fill();
    }

    if (pointer.active) scheduleDraw();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const spacing = 27;
    columns = Math.ceil(width / spacing) + 1;
    rows = Math.ceil(height / spacing) + 1;
    nodes = Array.from({ length: rows * columns }, (_, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      return {
        x: Math.min(width, column * spacing + (row % 2 ? spacing / 2 : 0)),
        y: Math.min(height, row * spacing)
      };
    });
    draw();
  }

  function onPointerMove(event) {
    const rect = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top, active: true };
    graphic.classList.add('is-hovering');
    const bounds = graphic.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - .5;
    const y = (event.clientY - bounds.top) / bounds.height - .5;
    graphic.style.setProperty('--pointer-tilt-x', `${clamp(-y * 3.4, -1.8, 1.8)}deg`);
    graphic.style.setProperty('--pointer-tilt-y', `${clamp(x * 4.5, -2.4, 2.4)}deg`);
    scheduleDraw();
  }

  function onPointerLeave() {
    pointer.active = false;
    graphic.classList.remove('is-hovering');
    graphic.style.setProperty('--pointer-tilt-x', '0deg');
    graphic.style.setProperty('--pointer-tilt-y', '0deg');
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    draw();
  }

  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(resize);
    observer.observe(graphic);
  } else {
    window.addEventListener('resize', resize);
  }
  if (finePointer.matches && !reducedMotion.matches) {
    graphic.addEventListener('pointermove', onPointerMove);
    graphic.addEventListener('pointerleave', onPointerLeave);
  }
  reducedMotion.addEventListener?.('change', event => {
    if (event.matches) onPointerLeave();
  });
  resize();

  if (reducedMotion.matches) return;
  const depthCards = [...document.querySelectorAll('.scan-option, .map-card, .map-tools, .story-art, .workflow-steps article, .how-grid article')];
  let scrollFrame = 0;
  const updateDepth = () => {
    scrollFrame = 0;
    const viewportCenter = window.innerHeight / 2;
    for (const card of depthCards) {
      const rect = card.getBoundingClientRect();
      if (rect.bottom < -80 || rect.top > window.innerHeight + 80) continue;
      const offset = clamp((rect.top + rect.height / 2 - viewportCenter) / viewportCenter, -1, 1);
      const rotation = offset * -3.2;
      const depth = (1 - Math.abs(offset)) * 8;
      card.style.setProperty('--scroll-tilt-x', `${rotation.toFixed(2)}deg`);
      card.style.setProperty('--scroll-depth', `${depth.toFixed(2)}px`);
    }
  };
  const requestDepthUpdate = () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(updateDepth);
  };
  window.addEventListener('scroll', requestDepthUpdate, { passive: true });
  window.addEventListener('resize', requestDepthUpdate);
  requestDepthUpdate();
}
