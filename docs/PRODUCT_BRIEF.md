# Coordinate — product prompt

Build a clean, premium, mobile-first website that teaches and demonstrates a local mapping workflow. Offer three clear inputs: a saved scan file, a live browser depth scan, and a regular phone-camera trail for devices without depth hardware. Ask for camera permission only after the matching camera action is tapped. Depth and imported point data can make a sparse 3D map. On a regular camera, let the user record small sections at any time by entering walked distance and direction; call the result an approximate, user-measured 2D trail and mark elevation as unknown. Do not infer metric scale, height, obstacle locations, or position from ordinary camera pixels. After processing, show the map bounds, let the user select a start point as `(0, 0, 0)`, enter an in-range destination, and calculate the shortest route through mapped cells that are confirmed walkable. Show a route animation over the map with coordinate reference lines and distance. Let the user save a partial section and continue scanning, or finish and save the processed map.

The first screen must explain the task in short, direct language. Keep the primary action obvious. Use a bright white and soft neutral palette, restrained blue/violet/coral color accents, small pill-shaped controls, readable labels, and a responsive layout. A saved scan file is an optional secondary path; no file is needed for the live workflow.

## Product rules

- Ask for camera permission only after a user starts the camera or scan; keep the start, partial-save, continue, and finish actions clear and usable on a phone.
- Request depth and camera tracking through a supported browser API; never invent metric depth from ordinary video.
- With a regular camera, build only a user-measured 2D trail from entered distances and directions. Label camera frame changes as visual hints only; do not call them metric depth, automatic odometry, or object detection. Keep Z disabled and explicitly unknown.
- On iPhone Safari, explain that a website cannot read ARKit LiDAR depth; native iOS ARKit integration requires a separate app build and LiDAR hardware.
- Keep scans and route calculations on-device. Do not upload camera frames, maps, or coordinates.
- Define axes as X right, Y forward, Z up. Let the user select an observed cell for the route origin and report coordinates in meters relative to it.
- Treat unknown and unconfirmed cells as unavailable. Route only through observed cells the user confirms as walkable; avoid blocked, steep, and diagonal-corner-cutting paths.
- Animate the planned route on the scan map. Call it a route preview, not captured or generated video footage.
- Keep saved scan import optional. Accept the project JSON schema and documented ASCII PLY/XYZ/CSV/TXT point clouds; validate size, coordinates, units, axes, schema, and bounds.
- Label the output as an experimental project route, never as a safety guarantee or mountain-navigation substitute.
- Keep object recognition, AI place naming, and native iOS app development out of this release.
- Treat the route as a preview, not a recorded video or a safe-navigation guarantee. The map is suitable for a student demonstration, not mountain navigation.

## Release gates

Run the test suite and JavaScript syntax checks before every published change. Review camera-permission timing, unsupported-device behavior, coordinate validation, responsive layout rules, accessibility labels, and local-only processing. Do not claim hardware compatibility without testing the named device and browser.
