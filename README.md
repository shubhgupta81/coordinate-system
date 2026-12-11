# Coordinate Spatial Mapping

A bright, mobile-first website for building a local XYZ scan map and calculating a shortest route through cells a person has explicitly confirmed as walkable.

## Current scanner support

- On compatible HTTPS browsers, the site requests a WebXR `immersive-ar` session with the `depth-sensing` feature only after **Start live scan** is tapped. Browser AR availability alone does not guarantee that depth sensing will start.
- Depth samples are processed locally into a sparse map. Cells are **not** automatically treated as walkable; users must review the map and confirm traversable cells.
- On devices without browser depth support, the button can open a camera-only preview after the user taps it. The preview cannot create a measured map or XYZ coordinates.
- On iPhone Safari, ordinary websites cannot read ARKit LiDAR depth. An iPhone requires a native ARKit scanner on LiDAR-capable hardware; this project accepts the optional JSON interchange format from `docs/SCAN_FORMAT.md`.
- This environment has no Xcode installation, so native iOS scanner source is not included in a published release until it can be built and checked with Xcode.

## Coordinates and routing

The local frame uses X right, Y forward from scan start, and Z up, in meters. A user selects a walkable map origin and enters an XYZ destination. A-star searches eight-connected observed cells, forbids diagonal corner cutting, rejects unknown or blocked cells, and applies a 35° sample slope cap. The planner reports route length, height change, and waypoint count. A route can be played and scrubbed as an animation over the map; it is not a recorded video.

The route is an experimental path through a reviewed scan. It is not certified for mountain navigation or proof of safety.

See `docs/PRODUCT_BRIEF.md` for the product prompt and implementation rules.

## Run and check

Serve this static folder over HTTPS (or localhost) in a supported browser. Camera/AR APIs require a secure context.

```sh
npm test
node --check app.js
node --check src/scanner.js
node --check src/planner.js
```

## GitHub Pages

In repository Settings → Pages, publish the `main` branch from the root folder. The static website is hosted at `https://shubhgupta81.github.io/coordinate-system/`.
