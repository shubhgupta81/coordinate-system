# Coordinate scan interchange format

The website can import a `fieldnote.scan.v1` JSON map. The schema name is retained for compatibility with maps already exported by the first scanner build. A saved project map can come from a compatible live depth scan or from the regular-camera trail tool.

The website can also import point clouds in uncompressed LAS 1.0–1.4, ASCII or binary PLY, XYZ, CSV, or TXT. LAS imports read the XYZ fields from point formats 0–10; compressed LAZ is not supported. Points must be finite XYZ values in meters. PLY vertices need named `x`, `y`, and `z` properties; vertex list properties are not supported. Delimited files may have an `x,y,z` header or three coordinate columns. Files are limited to 10 MB and 100,000 points. Other scanner formats, units, and axis conventions must be converted before import; a filename extension alone does not guarantee compatibility.

RGB photos do not contain 3D metric depth; uploading an area or mountain image creates a 2D coordinate grid (`metadata.source: "image-coordinate-grid"`, `metadata.mapType: "2d-image-grid"`, `metadata.elevationAvailable: false`) scaled to the user-entered width and height (`1 m` to `10 km`). Ordinary video files are not point-cloud files; a future depth-media importer would need per-pixel depth, camera calibration, depth units, timestamps, and camera poses for every frame.

Point-cloud imports become sparse observed map cells. The route finder can connect observed, unblocked cells without asking the user to confirm every cell individually. Unknown and blocked cells remain unavailable. A point cloud does not identify safe ground, hazards, or walkable surfaces, so its animated route is only a map preview.

```json
{
  "schema": "fieldnote.scan.v1",
  "units": "m",
  "frame": { "x": "right", "y": "forward", "z": "up" },
  "cellSize": 0.5,
  "origin": { "x": 0, "y": 0, "z": 0 },
  "width": 20,
  "height": 16,
  "cells": [
    { "x": 0, "y": 0, "z": 0, "observed": true, "walkable": true, "blocked": false }
  ]
}
```

Grid indices are integers from zero. The coordinate of a cell center is derived from its index, cell size, and origin. Each cell's `z` is height in meters above the origin. Missing cells remain unknown and cannot be routed through. A scanner may export obstacle cells as observed and blocked; a scan alone must not infer that a surface is safe to walk on. For a scan with `metadata.startCell`, the UI uses that captured cell as `(0, 0, 0)`. Imported point clouds keep the file's coordinate values and bounds.

Regular-camera maps use this same interchange format but include `metadata.elevationAvailable: false`, `metadata.mapType: "2d-trail"`, and `metadata.startCell`. Their coordinates come only from the distances and headings the user entered. They do not contain measured terrain, camera-derived scale, or automatically detected obstacles.
