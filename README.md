# Fieldnote Spatial Mapping

A premium, mobile-first website for building a local XYZ scan map and calculating a shortest route through cells a person has explicitly confirmed as walkable.

## Current scanner support

- On compatible HTTPS browsers, the site requests a WebXR `immersive-ar` session with the `depth-sensing` feature only after **Start depth scan** is tapped.
- Depth samples are processed locally into a sparse map. Cells are **not** automatically treated as walkable; users must review the map and confirm traversable cells.
- On iPhone Safari, ordinary websites cannot read ARKit LiDAR depth. An iPhone requires a native ARKit scanner on LiDAR-capable hardware; this project accepts the documented JSON interchange format from `docs/SCAN_FORMAT.md`.
- This environment has no Xcode installation, so native iOS scanner source is not included in a published release until it can be built and checked with Xcode.

## Coordinates and routing

The local frame uses X right, Y forward from scan start, and Z up, in meters. A user selects the displayed map origin and destination. A-star searches eight-connected observed cells, forbids diagonal corner cutting, rejects unknown or blocked cells, and applies a 35° sample slope cap. The planner reports route length, height change, and waypoint count.

The route is an experimental path through a reviewed scan. It is not certified for mountain navigation or proof of safety.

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
