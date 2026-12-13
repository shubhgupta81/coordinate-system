# Coordinate Spatial Mapping

A mobile- and desktop-friendly student project for opening a local map, making a measured camera trail, and previewing a route.

## Current scan support

- On a browser/runtime that exposes WebXR `immersive-ar` with the `depth-sensing` feature, the live scanner reads depth samples and camera poses on-device. A normal USB webcam stream does not provide these automatically. A laptop sensor may need its vendor driver/runtime or a local bridge; compatibility must be checked with the selected camera.
- The regular-camera option opens a camera stream and lets the user enter walked distance and direction for trail sections. The trail starts at the first point and is 2D. The camera frames are visual checks only; they do not supply metric depth, height, obstacles, or automatic tracking.
- Saved maps support this project's `fieldnote.scan.v1` JSON schema and point clouds in uncompressed LAS 1.0–1.4, ASCII/binary PLY, XYZ, CSV, and TXT. LAS point formats 0–10 are supported; LAZ compression is not. Files must be under 10 MB, have at most 100,000 points, and use meters.
- Raw photos and ordinary color videos are not converted into 3D maps. A depth recording must include synchronized depth frames, camera intrinsics, depth units, and camera poses; those formats vary by sensor and need a tested, sensor-specific importer. Showing a route over the original video also requires per-frame calibration and poses.

## Coordinates and route preview

After a map loads, the page shows its bounds and asks for two XYZ locations: where the user is now and where they want to go. A new live or regular-camera scan uses its starting point as `(0, 0, 0)` when available; imported point clouds keep the coordinates represented in the file. The route worker searches eight-connected observed map cells, rejects unknown or blocked cells, avoids diagonal corner cutting, and applies a 35° sample slope cap. The result is animated over the map. It is not an exported video or a safety-certified path.

This is a local mapping demonstration, not an obstacle-aware or mountain-navigation safety system. Camera frames, maps, and route calculations remain on-device; saving a map only happens after the user chooses an export action.

## Run and check

Serve this static folder over HTTPS (or localhost) in a supported browser. Camera and AR APIs require a secure context.

```sh
npm test
node --check app.js
node --check src/scanner.js
node --check src/planner.js
node --check src/point-cloud.js
node --check src/route-worker.js
```

See [docs/PRODUCT_BRIEF.md](docs/PRODUCT_BRIEF.md) for the build prompt and [docs/SCAN_FORMAT.md](docs/SCAN_FORMAT.md) for map formats.

## GitHub Pages

In repository Settings → Pages, publish the `main` branch from the root folder. The static website is hosted at <https://shubhgupta81.github.io/coordinate-system/>.
