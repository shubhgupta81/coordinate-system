# Fieldnote Spatial Lab

An educational coordinate mapping prototype for a college project. The site explains a local XYZ coordinate frame and lets visitors edit a sample terrain grid, choose an origin and destination, enter destination coordinates, add blocked cells, and calculate a short traversable path.

## Version 1 scope

- Static website hosted with GitHub Pages.
- Relative coordinates in meters: **X** is right, **Y** is forward, and **Z** is elevation above the selected origin.
- The sample map is generated in the browser. It is not captured from a camera or depth sensor.
- Route planning uses A* over an 8-connected 2D grid. Each edge cost is its 3D Euclidean length, using the sample elevation at each cell. Diagonal moves cannot cut between blocked cells.
- The route is a shortest path in this simplified grid model. It is not live navigation, a mountain-safe route, or proof that an area is walkable.

## Run locally

Open `index.html` in a modern browser. No build tools or server-side code are needed.

## Publish with GitHub Pages

In the repository, open **Settings → Pages**, select **Deploy from a branch**, then choose the `main` branch and `/ (root)`. GitHub Pages will publish the site at `https://shubhgupta81.github.io/coordinate-system/` after its first successful build.

## Camera and future work

This version does not request camera access. A browser website cannot reliably read iPhone LiDAR depth; real iPhone depth capture would require an ARKit native app or a device-specific integration. Future steps could add sensor capture, scan-quality checks, map persistence, slope constraints, and object detection, with device and field validation before any real-world navigation use.
