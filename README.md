# King's Field IV — 3D World Architecture Viewer

A lightweight, static Three.js 3D web viewer for exploring the interconnected world design of *King's Field IV: The Ancient City* (SLUS-20318), built directly from your own legally obtained ISO.

> **Legal / Copyright Notice:** This repository contains **no copyrighted game assets**, raw ISO dumps, extracted `.map` files, or generated `.glb` exports. All `/data/`, `/ref/`, and `*.glb` / `*.iso` / `*.dat` / `*.map` files are excluded via `.gitignore`. You must supply your own legal copy of the game ISO to extract geometry locally.

## Features

- **Exact PS2 Geometry Extraction** (pure Python + `numpy`, zero extra pip dependencies):
  - Reads `NNN.map` files and `param/obj.prm` directly from `/DATA/KF4.DAT` inside the ISO.
  - Decodes `PosedModelFile` VIF1 blocks (architecture + static map objects) matching Holyland's `render.cpp`.
  - Applies exact VU0 matrix conventions (`Map_PlaceRecordModels` & `ModelMatrix_BuildPartLocal` / `ModelMatrix_Build`).
  - Converts KF4 coordinates (`+X right, +Y down, +Z forward`) to glTF/Three.js (`+X right, +Y up, -Z forward`, `0.01` scale ≈ meters) with outward CCW winding alignment and exact vertex deduplication.
- **Full Interconnected World Graph**:
  - Resolves all 64 maps via referenced `origins[]` tables (`MapRecordInfo.neighbour_origin_index != 0xFF`).
  - Documents BFS extraction order, Forge story variants (`018`, `019`), The Dark Reality (`039`, `040`), and the 6 small non-Euclidean loop-closure seams in [`extractor/MAP_EXTRACTION_ORDER.md`](extractor/MAP_EXTRACTION_ORDER.md).
- **Strictly Static Three.js Viewer (`/web`)**:
  - Relative paths only, ready for `python -m http.server` or static Netlify deployment via [`netlify.toml`](netlify.toml).
  - Shading modes (`Zone Color`, `Elevation`, `Vertex Color`, `Clay Maquette`, `Wireframe`), `Objects` toggle, `FrontSide` cutaway toggle, dual `Y-Slice` elevation clipping planes, clickable floating area labels, Save Point / Boss POIs, connection graph overlay, guided architectural viewpoints, zone/map filtering, soloing, OrbitControls, and `WASD`/`QE` free-fly.

## Quickstart

### 1. Build the World Graph & Extraction Order
```powershell
python extractor/build_world_graph.py --iso "C:\path\to\KingsField_AncientCity.ISO"
```
This writes `data/world_graph.json`, `extractor/MAP_EXTRACTION_ORDER.md`, and `web/landmarks.json`.

### 2. Extract Maps to `.glb`
Extract just the starting area (`099.map` — Palace of Oath Exterior):
```powershell
python extractor/extract_map.py --iso "C:\path\to\KingsField_AncientCity.ISO" --single 99 --out web/test_room.glb --verify-aabb
```

Or extract all 64 modular chunks into `web/maps/`:
```powershell
python extractor/extract_map.py --iso "C:\path\to\KingsField_AncientCity.ISO" --all --verify-aabb
```

### 3. Preview Locally
```powershell
python -m http.server 8000 -d web
```
Open `http://localhost:8000` in your browser.

### 4. Static Deployment (Netlify)
`netlify.toml` is preconfigured with `publish = "web"`. Only deploy `web/` from a machine where you have generated your local `.glb` files (and keep `.glb` files out of public git repos).

## References & Credits

- [`verdite-project/holyland`](https://github.com/verdite-project/holyland) — PC port reference (`port/render/render.cpp`, `port/math/libvu0.c`, `game/automap_guide.c`)
- [`Voicedrew11/kfiv-decomp`](https://github.com/Voicedrew11/kfiv-decomp) — decompilation reference (`map.h`, `map.c`, `map_load.c`, `model.h`, `docs/GAME_DATA.md`)
