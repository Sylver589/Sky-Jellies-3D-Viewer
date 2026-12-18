# Sky Jellies 3D Viewer

[Open the live viewer](https://sylver589.github.io/Sky-Jellies-3D-Viewer/) · [View the GitHub repository](https://github.com/Sylver589/Sky-Jellies-3D-Viewer)

I’m Jaydn Nickie, a 3D artist on Sky Jellies, a collaborative game project with P1 Gaming. I modelled the astronaut and drone. For this showcase I refined the drone animation and staged both characters in a Blender desk scene. Use the arrows to switch between the two models and the scene.

Open [index.html](index.html) in Chrome or Edge. Internet access is required for Three.js r180. No build or local server is needed.

[Code index](#code-index) · [Edit guide](#edit-guide) · [Assets](#assets) · [Notes](#notes)

## Code index

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | Page, controls, process timeline, Three.js startup |
| [css/style.css](css/style.css) | Layout and responsive styling |
| [js/viewer-core.js](js/viewer-core.js) | Model selection, camera, animation, user controls and process timeline |
| [js/characters.js](js/characters.js) | Custom character shaders, expressions and scanner alignment |
| [js/environment.js](js/environment.js) | Desk GLB, camera presets, PBR, HDR sky and shadows |

## Edit guide

Search for these names in the linked file (Ctrl+F or Ctrl+Shift+O in VS Code).

| Feature | Location |
| --- | --- |
| Camera, switching, playback | [viewer-core.js](js/viewer-core.js): `fitCamera`, `selectModel`, `applyPose` |
| Page-scroll/zoom behavior | [viewer-core.js](js/viewer-core.js): `initialize`, `connectUI` |
| Drone reaction | [viewer-core.js](js/viewer-core.js): `sayHello`, `clickDrone`; [characters.js](js/characters.js): `FaceAnimation.update` |
| Process timeline | [viewer-core.js](js/viewer-core.js): `steps`, `selectStep` |
| Character materials and scanner | [characters.js](js/characters.js): `LegacyMaterials`, `ScannerAlignment` |
| Desk cameras and lighting | [environment.js](js/environment.js): `presetView`, `subjectBounds`, `defaults`, `EnvironmentLighting` |
| Layout and visible controls | [style.css](css/style.css): Final layout; [index.html](index.html) |

## Assets

`data/` contains generated Base64 model, eye and HDR data. Do not edit the encoded strings by hand. The environment and HDR data load on demand. `assets/` holds the video, previews, logo and genuine process images.

## Notes

- Left drag orbits, right drag pans, and wheel zooms directly over the canvas. Outside the canvas, wheel scroll moves the page. Touch supports orbit and pinch zoom. Click the drone itself to trigger its happy expression.
- Original GLBs and animation are unchanged. The drone's temporary happy expression is a browser-side reaction, not a new Blender animation. Desk lighting approximates the Blender render.
- The scene remains a standalone submission build. Publishing interactive models exposes mesh data to visitors; do not upload without permission for all assets. Base64 is not protection.
- Open this README in VS Code and press Ctrl+Shift+V for clickable file links.

### Revised interactive viewer
- Desk camera presets and numbered hotspots use eased transitions; direct orbit input interrupts a transition. Hotspots track the astronaut, drone, plant and phone (wide desk composition).
- Wireframe renders a teal overlay on the original posed materials.
- The desk drone screen uses a dark reflective PBR material; no animated face is added to the static environment.
