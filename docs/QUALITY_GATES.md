# Coordinate engineering rules

These rules apply before changes are published to GitHub Pages.

## Sensor and privacy rules

- Never label a simulated grid, webcam preview, or imported point set as a live depth scan.
- Ask for camera access only after the user taps **Start live scan** or opens the explicit live preview.
- A regular-camera trail must use only distances and directions entered by the user. It can be saved after one checkpoint, including a one-cell partial map. Do not infer scale, elevation, position, or obstacles from pixels; label height unknown and explain that only the entered trail is represented.
- A depth section can be saved after the first valid point, without forcing a minimum area size. Ask whether the user wants to continue scanning or finish and process the map.
- Process scan data on the device. Do not upload images, depth frames, or coordinates to a server.
- Stop the AR session and release camera resources when the user ends a scan or leaves the scan screen.
- Store a scan only after the user explicitly saves or exports it.

## Coordinates and routing rules

- Use meters and a local frame: X sideways, Y forward, Z up. For a new scan, the first captured location is `(0, 0, 0)`; imported maps retain their own coordinates.
- After mapping, ask for exactly two locations: where the user is now and the destination. Show limits before routing and explain when a value is outside them.
- Keep unknown and blocked cells out of the route. Search connected observed cells without asking the user to mark each point one by one; label the result as a preview, not as safe or confirmed walkable terrain.
- A blocked, unknown, or over-slope cell is never a route node.
- Prevent diagonal corner cutting between blocked cells.
- Report total route distance, vertical change, waypoint count, and target coordinates.
- Accept typed X/Y/Z destinations only when they resolve to a measured map cell within the map's vertical tolerance.
- Show route animation over the map as a preview; do not represent it as a recorded video.
- Describe the output as an experimental map route, never as a mountain safety guarantee.

## Release gates

- Run `npm test` and `node --check` on every JavaScript entry point.
- Validate scan-file schema and reject malformed, non-finite, or unsupported data.
- Validate point-cloud imports and clearly reject unsupported encodings, malformed data, and oversized files.
- Check that camera streams stop on close/page exit and that the depth scan retains visible save controls while active.
- Make one atomic commit only after the complete local change passes its checks.
- A physical sensor claim requires a run on the named device and browser. Unit tests do not count as a hardware test.
- Do not publish native iOS scanner code until it builds with Xcode. This workspace currently lacks Xcode.
