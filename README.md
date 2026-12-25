# Birdie's design studio

A drawing and 3D design studio for making rings, pendants, earrings, keychains and cookie cutters to 3D print.
It runs entirely in the web browser: no account, no server. Designs and photos stay on the device they were made on.

## Changing it

Plain JavaScript with no build step. GitHub Pages serves the files exactly as they are, so a change to the `main` branch is live a minute or two later.
To run it on a computer: `python3 -m http.server` in this folder, then open http://localhost:8000.

- `js/app.js` the screens and tools
- `js/geo.js` curves and patterns, `js/text.js` and `js/fonts.js` lettering
- `js/photo.js`, `js/trace.js`, `js/imgutil.js` photo of a drawing into shapes
- `js/build.js`, `js/kernel.js`, `js/cutter.js` 2D into 3D, and cookie cutters
- `js/view.js` the 3D view, `js/tryon.js` trying a ring on a photo of a hand

## Other people's work in here

three.js, Manifold, MediaPipe, Delaunator, Constrainautor, robust-predicates and the lettering fonts. Their licences are in `licenses/`.
