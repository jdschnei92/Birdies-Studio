# Birdie's design studio

A drawing and 3D design studio for making rings, pendants, earrings, keychains, cookie cutters and anything built from solid blocks to 3D print.
It runs entirely in the web browser: no account, no server. Designs and photos stay on the device they were made on.

## Changing it

Plain JavaScript with no build step. GitHub Pages serves the files exactly as they are, so a change to the `main` branch is live a minute or two later.
To run it on a computer: `python3 -m http.server` in this folder, then open http://localhost:8000.

- `js/app.js` the screens and tools
- `js/geo.js` curves and patterns, `js/text.js` and `js/fonts.js` lettering
- `js/photo.js`, `js/trace.js`, `js/imgutil.js` photo of a drawing into shapes
- `js/build.js`, `js/kernel.js`, `js/cutter.js` 2D into 3D, and cookie cutters
- `js/view.js` the 3D view, `js/tryon.js` trying a ring on a photo of a hand

### Building Blocks

`blocks.html` is its own page, opened from the home screen, so its large CAD engine only loads when it is wanted. It is for making solid things: draw on a flat side, push or pull it, draw on that, round the edges.

- `js/blocks/app.js` the screens, `sketch.js` lines and arcs on a page, `scene.js` the 3D view
- `js/blocks/place.js` where a shape sits, tilts and repeats; `handles.js` the Move, Turn and Size handles on the model
- `js/blocks/dome.js` the smooth skin over a domed side
- `js/blocks/texture.js` bricks, shingles and other textures, laid on the finished solid with Manifold; `texlist.js` their names
- `js/blocks/engine.js` replays a build's steps on the CAD engine, in `worker.js`
- `vendor/occt/wasm.js` is `occt-wasm.wasm` from the npm package occt-wasm 5.29.0, gzipped and base64 encoded, unchanged

## Other people's work in here

three.js, Open CASCADE Technology (through occt-wasm), Manifold, MediaPipe, Delaunator, Constrainautor, robust-predicates and the lettering fonts. Their licences are in `licenses/`.
