const MAX_SCAN_POINTS = 40_000;
const MAX_RANGE_METERS = 12;

export async function detectDepthSupport(xr = globalThis.navigator?.xr) {
  if (!xr?.isSessionSupported) return { supported: false, code: 'no-webxr', message: 'This browser does not provide WebXR depth access.' };
  try {
    const supported = await xr.isSessionSupported('immersive-ar');
    return supported
      ? { supported: true, code: 'webxr-ar', message: 'An immersive AR session is available; depth sensing is confirmed when a scan starts.' }
      : { supported: false, code: 'no-ar-session', message: 'This device or browser does not support an immersive AR scan.' };
  } catch {
    return { supported: false, code: 'support-check-failed', message: 'The browser could not confirm AR support.' };
  }
}

export function transformPoint(matrix, point) {
  return {
    x: matrix[0] * point.x + matrix[4] * point.y + matrix[8] * point.z + matrix[12],
    y: matrix[1] * point.x + matrix[5] * point.y + matrix[9] * point.z + matrix[13],
    z: matrix[2] * point.x + matrix[6] * point.y + matrix[10] * point.z + matrix[14]
  };
}

export function invertRigidTransform(m) {
  const result = new Float32Array(16);
  result[0] = m[0]; result[1] = m[4]; result[2] = m[8];
  result[4] = m[1]; result[5] = m[5]; result[6] = m[9];
  result[8] = m[2]; result[9] = m[6]; result[10] = m[10];
  result[15] = 1;
  const tx = m[12], ty = m[13], tz = m[14];
  result[12] = -(result[0] * tx + result[4] * ty + result[8] * tz);
  result[13] = -(result[1] * tx + result[5] * ty + result[9] * tz);
  result[14] = -(result[2] * tx + result[6] * ty + result[10] * tz);
  return result;
}

function mapNormalizedViewToDepth(info, u, v) {
  const m = info.normDepthBufferFromNormView.matrix;
  const x = m[0] * u + m[4] * v + m[12];
  const y = m[1] * u + m[5] * v + m[13];
  return { x: Math.min(info.width - 1, Math.max(0, Math.floor(x * info.width))), y: Math.min(info.height - 1, Math.max(0, Math.floor(y * info.height))) };
}

export function sampleDepthView(frame, view, pose, info, inverseOrigin, sampleColumns = 22, sampleRows = 14) {
  const projection = view.projectionMatrix;
  const cameraToReference = pose.transform.matrix;
  const points = [];
  for (let row = 1; row < sampleRows - 1; row += 1) {
    for (let column = 1; column < sampleColumns - 1; column += 1) {
      const u = column / (sampleColumns - 1);
      const v = row / (sampleRows - 1);
      const pixel = mapNormalizedViewToDepth(info, u, v);
      const depth = info.getDepthInMeters(pixel.x, pixel.y);
      if (!Number.isFinite(depth) || depth <= 0.1 || depth > MAX_RANGE_METERS) continue;
      const ndcX = u * 2 - 1;
      const ndcY = 1 - v * 2;
      const cameraPoint = {
        x: (ndcX + projection[8]) / projection[0] * depth,
        y: (ndcY + projection[9]) / projection[5] * depth,
        z: -depth
      };
      const referencePoint = transformPoint(cameraToReference, cameraPoint);
      const localCameraPoint = transformPoint(inverseOrigin, referencePoint);
      const local = { x: localCameraPoint.x, y: -localCameraPoint.z, z: localCameraPoint.y };
      if (Math.abs(local.x) <= 30 && Math.abs(local.y) <= 30 && Math.abs(local.z) <= 15) points.push(local);
    }
  }
  return points;
}

function poseMoved(last, current) {
  if (!last) return true;
  const p = current.transform.position;
  const distance = Math.hypot(p.x - last.position.x, p.y - last.position.y, p.z - last.position.z);
  const q = current.transform.orientation;
  const dot = Math.abs(q.x * last.orientation.x + q.y * last.orientation.y + q.z * last.orientation.z + q.w * last.orientation.w);
  const angle = 2 * Math.acos(Math.min(1, dot));
  return distance > 0.12 || angle > 0.08;
}

export async function startDepthScan({ onStatus = () => {}, overlayRoot } = {}) {
  const xr = globalThis.navigator?.xr;
  const support = await detectDepthSupport(xr);
  if (!support.supported) throw new Error(support.message);
  const canvas = document.querySelector('#xrCanvas');
  const gl = canvas?.getContext('webgl', { xrCompatible: true, alpha: true, antialias: false });
  if (!gl) throw new Error('This browser could not initialize the AR display.');
  await gl.makeXRCompatible();
  const options = {
    requiredFeatures: ['depth-sensing'],
    optionalFeatures: ['local-floor', 'dom-overlay'],
    depthSensing: { usagePreference: ['cpu-optimized'], formatPreference: ['float32', 'luminance-alpha'] }
  };
  if (overlayRoot) options.domOverlay = { root: overlayRoot };
  let session;
  try {
    session = await xr.requestSession('immersive-ar', options);
  } catch (error) {
    throw new Error(error?.message?.includes('depth') ? 'AR is available, but this browser did not grant a depth-sensing stream.' : 'The device could not start an AR depth session. Check camera permission and try again.');
  }
  let layer;
  let referenceSpace;
  try {
    layer = new XRWebGLLayer(session, gl);
    session.updateRenderState({ baseLayer: layer });
    try { referenceSpace = await session.requestReferenceSpace('local-floor'); }
    catch { referenceSpace = await session.requestReferenceSpace('local'); }
  } catch (error) {
    try { await session.end(); } catch { /* Session may already have ended. */ }
    throw new Error(`Could not initialize the AR scan session: ${error.message}`);
  }

  let originMatrix = null;
  let lastPose = null;
  let lastSampleAt = 0;
  let points = [];
  let depthFrames = 0;
  let stopped = false;
  let resolveFinish;
  const finished = new Promise(resolve => { resolveFinish = resolve; });
  onStatus('Move slowly and sweep the area. The map is built from depth samples on this device.');

  function finish() {
    if (stopped) return;
    stopped = true;
    resolveFinish({ points, depthFrames });
  }
  session.addEventListener('end', finish, { once: true });
  function onFrame(time, frame) {
    if (stopped) return;
    session.requestAnimationFrame(onFrame);
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const pose = frame.getViewerPose(referenceSpace);
    if (!pose) return;
    if (!originMatrix) originMatrix = invertRigidTransform(pose.transform.matrix);
    if (!poseMoved(lastPose, pose) || time - lastSampleAt < 150) return;
    const view = pose.views[0];
    let depthInfo;
    try { depthInfo = frame.getDepthInformation(view); } catch { depthInfo = null; }
    if (!depthInfo?.getDepthInMeters) {
      onStatus('AR is tracking, but no depth frame is available yet. Keep scanning or finish to stop.');
      return;
    }
    const batch = sampleDepthView(frame, view, pose, depthInfo, originMatrix);
    if (!batch.length) return;
    points = points.concat(batch).slice(-MAX_SCAN_POINTS);
    depthFrames += 1;
    lastPose = { position: { ...pose.transform.position }, orientation: { ...pose.transform.orientation } };
    lastSampleAt = time;
    onStatus(`${depthFrames} depth views · ${points.length.toLocaleString()} points captured`);
  }
  session.requestAnimationFrame(onFrame);
  return {
    finished,
    snapshot() { return { points: points.map(point => ({ ...point })), depthFrames }; },
    async stop() { try { await session.end(); } catch { finish(); } return finished; },
    get pointCount() { return points.length; }
  };
}

export function scanPointsToGrid(points, cellSize = 0.5, { allowPartial = false } = {}) {
  if (!Array.isArray(points) || points.length < (allowPartial ? 1 : 12)) throw new Error(allowPartial ? 'Capture at least one valid depth point before saving this section.' : 'The scan is too sparse to build a map. Move slowly and capture more views.');
  const buckets = new Map();
  for (const point of points) {
    if (![point.x, point.y, point.z].every(Number.isFinite)) continue;
    const x = Math.floor(point.x / cellSize);
    const y = Math.floor(point.y / cellSize);
    const key = `${x},${y}`;
    const bucket = buckets.get(key) ?? { x, y, zs: [] };
    bucket.zs.push(point.z);
    buckets.set(key, bucket);
  }
  if (buckets.size < (allowPartial ? 1 : 4)) throw new Error('The scan does not contain enough valid depth points.');
  const minX = Math.min(...[...buckets.values()].map(bucket => bucket.x));
  const minY = Math.min(...[...buckets.values()].map(bucket => bucket.y));
  const maxX = Math.max(...[...buckets.values()].map(bucket => bucket.x));
  const maxY = Math.max(...[...buckets.values()].map(bucket => bucket.y));
  if (!allowPartial && (maxX - minX < 1 || maxY - minY < 1)) throw new Error('The scan needs coverage in both the X and Y directions. Sweep across the area, not in place.');
  const cells = [...buckets.values()].map(bucket => {
    const elevations = bucket.zs.sort((a, b) => a - b);
    const z = elevations[Math.floor(elevations.length / 2)];
    return { x: bucket.x - minX, y: bucket.y - minY, z, observed: true, walkable: false, blocked: false };
  });
  return {
    schema: 'fieldnote.scan.v1', units: 'm', frame: { x: 'right', y: 'forward', z: 'up' }, cellSize,
    origin: { x: minX * cellSize, y: minY * cellSize, z: 0 }, width: maxX - minX + 1, height: maxY - minY + 1,
    cells, metadata: { source: 'webxr-depth', pointCount: points.length, partial: allowPartial }
  };
}
