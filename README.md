# Sky Jellies 3D Viewer

Open [index.html](index.html) in Chrome or Edge. Internet access is required for Three.js r180; no local server or npm setup is needed.

[Code index](#code-index) · [Edit guide](#edit-guide) · [Asset data](#asset-data) · [Notes](#notes)

## Code index

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | Page content, controls, import map and startup. |
| [css/style.css](css/style.css) | Layout, components and responsive styling. |
| [js/viewer-core.js](js/viewer-core.js) | Model switching, camera, playback, interaction and rendering loop. |
| [js/characters.js](js/characters.js) | Astronaut/drone shaders, facial animation and scanner alignment. |
| [js/environment.js](js/environment.js) | Desk loading, camera presets, PBR materials, HDR lighting and shadows. |

## Edit guide

| To change… | Open and find (Ctrl+F) |
| --- | --- |
| Character framing / Follow | [`fitCamera`](js/viewer-core.js#L134), `followStep` |
| Model names / switching | [`selectModel`](js/viewer-core.js#L170) |
| Playback / camera controls | [`connectUI`](js/viewer-core.js#L219), `render` |
| Character colour / visor / eyes | [`fragmentShader`](js/characters.js#L71), `LegacyMaterials` |
| Expression timing / scanner | [`FaceAnimation`](js/characters.js#L8), `ScannerAlignment` |
| Desk camera angles | [`presetView`](js/environment.js#L39) |
| Desk lighting defaults / shadows | [`defaults`](js/environment.js#L87), `EnvironmentLighting` |
| Lighting slider ranges / labels | [`environment-lighting`](index.html#L94) |
| Page text / contact link | [`services-section`](index.html#L144) |

## Asset data

`data/` contains generated model, texture and animation payloads, not hand-written application logic. Long base64 strings are intentional; do not edit them by hand.

- [model-inline.js](data/model-inline.js) — astronaut and drone GLBs.
- [face-data.js](data/face-data.js) — original eye textures and expression curves.
- [environment-model.js](data/environment-model.js) — desk GLB (loaded on demand).
- [environment-light-data.js](data/environment-light-data.js) — HDR pixels (loaded on demand).
- [assets/](assets/) — logo, fallback previews and prerecorded drone video.

## Notes

- Character shading and native GLB motion are independent of desk lighting. Scanner alignment and eye overlays are browser-side corrections; desk lighting approximates the Blender render.
- Keep original GLBs, textures and exporter scripts in a separate development archive. Interactive geometry can be extracted from a public website; this is a private prototype.
- In VS Code, open this README and press `Ctrl+Shift+V` for its clickable Markdown preview. On GitHub, relative links open the corresponding files automatically. Edit-guide links jump to source lines on GitHub. If your local Markdown viewer opens only the file, use `Ctrl+F` for the named function or `Ctrl+Shift+O` for symbols in VS Code.
