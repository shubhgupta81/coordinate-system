# Coordinate Spatial Mapping

A bright, mobile-first website for opening or creating a local XYZ map, entering a starting point and destination, and watching an animated route preview.

## Current scanner support

- On compatible HTTPS browsers, the site requests a WebXR `immersive-ar` session with the `depth-sensing` feature only after **Start live depth scan** is tapped. Browser AR availability alone does not guarantee that depth sensing will start. Save controls stay available during the scan, once the first depth point has been captured.
- Depth samples are processed locally into a sparse map. Unknown and blocked cells remain unavailable; observed cells do not imply that a surface is safe to walk on.
- iPhone browsers do not provide this site with WebXR live AR depth. iPhone 13 has no LiDAR; iPhone 13 Pro has LiDAR, but accessing it from a website still requires browser support that iOS does not currently provide. Native ARKit scanning would require a separate iOS app.
- On devices without depth support, **Use this phone camera** opens the rear camera after the user taps it. The user marks straight trail segments by entering the distance walked and choosing a direction relative to the start heading. This creates a small, saveable 2D trail; camera pixels do not provide its scale, elevation, obstacle detection, or automatic position tracking. The route covers only the trail the user entered.
- Saved maps can be opened as this project's JSON format. Point clouds can be opened from ASCII or binary PLY, XYZ, CSV, or TXT files with X/Y/Z values in meters and X-right, Y-forward, Z-up axes. Files are limited to 10 MB and 100,000 points. Other formats and coordinate conventions need conversion before import.

## Coordinates and routing

The local frame uses X right, Y forward from scan start, and Z up, in meters. After a scan loads, the site shows the map limits and asks for two XYZ points: where the user is now and where they want to go. Scan-generated maps use their captured start as `(0, 0, 0)`; imported point clouds use the file's coordinates. A worker runs A-star across eight-connected observed cells, rejects unknown or blocked cells, prevents diagonal corner cutting, and applies a 35° sample slope cap. The map animation shows the result; it is not an exported video file.

The route is an experimental connection through captured points. It is not obstacle-aware, a verified walking path, or certified for mountain navigation.

See `docs/PRODUCT_BRIEF.md` for the product prompt and implementation rules. Camera previews, maps, and coordinates remain on-device; an exported file is only created after the user chooses a save action.

## Run and check

Serve this static folder over HTTPS (or localhost) in a supported browser. Camera/AR APIs require a secure context.

```sh
npm test
node --check app.js
node --check src/scanner.js
node --check src/planner.js
node --check src/point-cloud.js
node --check src/route-worker.js
```

## GitHub Pages

In repository Settings → Pages, publish the `main` branch from the root folder. The static website is hosted at `https://shubhgupta81.github.io/coordinate-system/`.
