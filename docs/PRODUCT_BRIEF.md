# Coordinate — product prompt

Build a clean, premium, mobile-first website that teaches and demonstrates a local XYZ mapping workflow. A user starts the camera only by pressing a clear **Start live scan** button. On browsers that can provide measured depth, scan the nearby area on-device, show the resulting sparse map, let the user mark known walkable cells, set a map cell as `(0, 0, 0)`, enter a destination as X/Y/Z in meters, and calculate a shortest route through the confirmed map. Show the route as an animation over the mapped area with coordinate reference lines and route measurements.

The first screen must explain the task in short, direct language. Keep the primary action obvious. Use a bright white and soft neutral palette, restrained blue/violet/coral color accents, small pill-shaped controls, readable labels, and a responsive layout. A saved scan file is an optional secondary path; no file is needed for the live workflow.

## Product rules

- Ask for camera permission only after a user starts the camera or scan.
- Request depth and camera tracking through a supported browser API; never invent metric depth from ordinary video.
- If only a regular camera stream is available, show a live preview and state clearly that it cannot generate an XYZ map.
- On iPhone Safari, explain that a website cannot read ARKit LiDAR depth; native iOS ARKit integration requires a separate app build and LiDAR hardware.
- Keep scans and route calculations on-device. Do not upload camera frames, maps, or coordinates.
- Define axes as X right, Y forward, Z up. Let the user select an observed cell for the route origin and report coordinates in meters relative to it.
- Treat unknown and unconfirmed cells as unavailable. Route only through observed cells the user confirms as walkable; avoid blocked, steep, and diagonal-corner-cutting paths.
- Animate the planned route on the scan map. Call it a route preview, not captured or generated video footage.
- Keep the saved scan import optional and validate its schema and bounds.
- Label the output as an experimental project route, never as a safety guarantee or mountain-navigation substitute.
- Keep object recognition, AI place naming, and native iOS app development out of this release.

## Release gates

Run the test suite and JavaScript syntax checks before every published change. Review camera-permission timing, unsupported-device behavior, coordinate validation, responsive layout rules, accessibility labels, and local-only processing. Do not claim hardware compatibility without testing the named device and browser.
