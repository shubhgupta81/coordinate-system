# Coordinate — build prompt

Build a simple, device-neutral mapping website. Let people open a supported saved point cloud, scan with a compatible live depth sensor, create a measured 2D trail with a regular camera, or upload a mountain/terrain/area image to generate a 1 m–10 km 2D coordinate grid directly on the image. After a map is created, show its coordinate limits and ask for only two locations: where the user is now and where they want to go. Use the start of a live scan or regular-camera trail as `(0, 0, 0)` when available; image coordinate grids place `(0, 0)` at the bottom-left corner across the user-chosen span; imported maps retain their source coordinates. Check the inputs against the mapped points, find a short connected route, and animate it on the map with processing progress and playback controls.

## Product rules

- Keep all camera and map processing on-device. Ask for camera permission only after the user starts a scan.
- Keep the product device-neutral. Do not mention a particular phone brand or model in the interface.
- A normal browser video stream contains image frames, not guaranteed depth, camera calibration, or camera poses. Never claim a photo/video alone creates a metric 3D map. To process RGB-D video or depth photos, a supported camera format must provide the depth data, intrinsics, depth scale, timestamps, and per-frame poses needed to place points into one map.
- A connected USB camera is not automatically a depth source. Live mapping requires a sensor-specific driver/runtime or browser API that exposes synchronized depth and tracking. Do not enable the depth action based on video-camera availability alone.
- A regular RGB camera creates the existing user-measured 2D trail only: distance and direction entries set its scale and shape. Its origin is the first point. Do not describe it as an automatic scan, metric reconstruction, or obstacle detector. Keep height explicitly unknown.
- Accept project JSON maps, supported point-cloud formats listed in `docs/SCAN_FORMAT.md`, and area/terrain photographs for user-scaled 2D coordinate grids (1 m up to 10 km). Never claim a color photo alone measures 3D depth or elevation; keep height explicitly unmeasured and let the user export the gridded image as PNG or JSON. Reject unsupported videos/containers with a clear explanation.
- For route video over original camera footage, require synchronized camera poses and calibration for the scan. Until those are available, show the animated route over the map and do not call it a video of the scanned area.
- Use meters and explain the map's coordinate frame. Keep unknown and blocked cells unavailable; route only through connected observed cells and apply slope and corner-cutting checks. A mapped point does not prove the ground is safe to walk on.
- Keep the route calculation local. Show progress, animate the route, and allow pause, replay, and scrubbing.
- Label the result as an experimental route preview, not a safety guarantee or mountain-navigation substitute.

## Interface direction

Use short, direct words and clear choices. Keep the existing bright, premium style, but make the scan options generic across phones, laptops, and external sensors. Explain required file data beside the upload action and put detailed compatibility and safety notes below the main workflow.

## Open hardware requirements

Live external-camera integration and depth-photo/video processing cannot be completed generically without the camera make/model, its SDK/runtime, and representative sample exports. Select one target camera and test its actual stream and file format before claiming support. Do not claim hardware compatibility from code checks alone.
