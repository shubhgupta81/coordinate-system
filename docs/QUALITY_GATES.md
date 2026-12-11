# Coordinate engineering rules

These rules apply before changes are published to GitHub Pages.

## Sensor and privacy rules

- Never label a simulated grid, webcam preview, or imported point set as a live depth scan.
- Ask for camera access only after the user taps **Start live scan** or opens the explicit live preview.
- A camera-only preview is never a depth scan and must not produce metric coordinates. If the browser cannot provide depth, say so and explain the native iOS ARKit handoff; never fall back to guessed distances.
- Process scan data on the device. Do not upload images, depth frames, or coordinates to a server.
- Stop the AR session and release camera resources when the user ends a scan or leaves the scan screen.
- Store a scan only after the user explicitly saves or exports it.

## Coordinates and routing rules

- Use meters and a local right-handed frame: X right, Y forward, Z up. The selected origin is `(0, 0, 0)`.
- Keep unknown cells blocked. A route may only use observed, user-confirmed walkable cells.
- A blocked, unknown, or over-slope cell is never a route node.
- Prevent diagonal corner cutting between blocked cells.
- Report total route distance, vertical change, waypoint count, and target coordinates.
- Accept typed X/Y/Z destinations only when they resolve to a measured map cell within the map's vertical tolerance.
- Show route animation over the map as a preview; do not represent it as a recorded video.
- Describe the output as an experimental map route, never as a mountain safety guarantee.

## Release gates

- Run `npm test` and `node --check` on every JavaScript entry point.
- Validate scan-file schema and reject malformed, non-finite, or unsupported data.
- Make one atomic commit only after the complete local change passes its checks.
- A physical sensor claim requires a run on the named device and browser. Unit tests do not count as a hardware test.
- Do not publish native iOS scanner code until it builds with Xcode. This workspace currently lacks Xcode.
