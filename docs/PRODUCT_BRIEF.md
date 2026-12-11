# Coordinate — product prompt

Build a clean, premium, mobile-first website that teaches and demonstrates local mapping. Offer three clear inputs: a saved scan file, a live browser depth scan, and a regular phone-camera trail for devices without depth hardware. Ask for camera permission only after the matching camera action is tapped. Depth and imported point data can make a sparse 3D map. On a regular camera, let the user record small sections by entering walked distance and direction; call the result a user-measured 2D trail and mark elevation as unknown. Do not infer metric scale, height, obstacle locations, or position from ordinary camera pixels. After processing, show map limits and ask for only two items: the user's current XYZ coordinates and the destination XYZ coordinates. For scans with a saved start, initialize the current point at `(0, 0, 0)`; for imported data, use the file's own coordinates. Process the points asynchronously, find a shortest connected route, and automatically play its animated path over the map. Let the user pause, replay, or scrub the animation. Keep partial-save and finish actions available during scanning.

The first screen must explain the task in short, direct language. Keep the primary action obvious. Use a bright white and soft neutral palette, restrained blue/violet/coral color accents, small pill-shaped controls, readable labels, and a responsive layout. A saved scan file is an optional secondary path; no file is needed for the live workflow.

## Product rules

- Ask for camera permission only after a user starts the camera or scan; keep the start, partial-save, continue, and finish actions clear and usable on a phone.
- Request depth and camera tracking through a supported browser API; never invent metric depth from ordinary video.
- With a regular camera, build only a user-measured 2D trail from entered distances and directions. Label camera frame changes as visual hints only; do not call them metric depth, automatic odometry, or object detection. Keep Z disabled and explicitly unknown.
- Explain that the base iPhone 13 has no LiDAR; the 13 Pro does, but iPhone browsers do not expose the WebXR immersive AR depth required by this website. Native ARKit scanning requires a separate iOS app.
- Keep scans and route calculations on-device. Do not upload camera frames, maps, or coordinates.
- Define axes as X right, Y forward, Z up. Ask for the current location and destination in one clearly labeled XYZ group each; show file or scan bounds beside them.
- Keep unknown and blocked cells unavailable. Route through observed cells, reject steep edges, and prevent diagonal corner cutting. Do not imply that a point-cloud surface is safe or walkable.
- Calculate routes off the main page thread when workers are available. Show real map-search progress, then automatically animate the route; do not claim the animation is a recorded or exported video.
- Keep saved scan import optional. Accept the project JSON schema and ASCII/binary PLY, XYZ, CSV, and TXT point clouds; validate size, points, coordinates, units, axes, schema, and bounds.
- Label the output as an experimental project route, never as a safety guarantee or mountain-navigation substitute.
- Keep object recognition, AI place naming, and native iOS app development out of this release.
- Treat the route as a preview, not a recorded video or a safe-navigation guarantee. The map is suitable for a student demonstration, not mountain navigation.

## Release gates

Run the test suite and JavaScript syntax checks before every published change. Review camera-permission timing, unsupported-device behavior, both coordinate forms, route worker, responsive layout, reduced-motion/accessibility behavior, and local-only processing. Do not claim hardware compatibility without testing the named device and browser.
