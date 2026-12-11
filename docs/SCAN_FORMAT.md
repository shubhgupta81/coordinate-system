# Coordinate scan interchange format

The website can import a JSON file produced by a future native ARKit scanner or a supported WebXR depth scanner. The `fieldnote.scan.v1` schema name is retained for compatibility with maps already exported by the first scanner build.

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
