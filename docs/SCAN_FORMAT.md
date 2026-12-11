# Coordinate scan interchange format

The website can import a JSON file produced by a future native ARKit scanner or a supported WebXR depth scanner. The `fieldnote.scan.v1` schema name is retained for compatibility with maps already exported by the first scanner build.

The website can also import point clouds as ASCII PLY, XYZ, CSV, or TXT, with finite X/Y/Z values in meters and a local X-right, Y-forward, Z-up frame. ASCII PLY needs named `x`, `y`, and `z` vertex properties. Binary PLY and non-meter coordinates are rejected. Point-cloud imports become sparse map cells that must be reviewed and confirmed walkable before routing.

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

Grid indices are integers from zero. The coordinate of a cell center is derived from its index, cell size, and origin. Each cell's `z` is height in meters above the origin. Missing cells remain unknown and cannot be routed through. A scanner may export obstacle cells as observed and blocked; a scan alone must not infer that a surface is safe to walk on.

Regular-camera maps use this same interchange format but include `metadata.elevationAvailable: false`, `metadata.mapType: "2d-trail"`, and `metadata.startCell`. Their coordinates come only from the distances and headings the user entered. They do not contain measured terrain, camera-derived scale, or automatically detected obstacles.
