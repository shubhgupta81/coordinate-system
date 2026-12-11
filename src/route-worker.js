import { findShortestPath } from './planner.js';

self.addEventListener('message', event => {
  const { scan, start, goal, requestId } = event.data;
  try {
    const route = findShortestPath(scan, start, goal, {
      maxSlopeDeg: 35,
      allowUnconfirmed: true,
      onProgress: progress => self.postMessage({ type: 'progress', requestId, progress })
    });
    self.postMessage({ type: 'complete', requestId, route });
  } catch (error) {
    self.postMessage({ type: 'error', requestId, error: error.message || 'Route processing failed.' });
  }
});
