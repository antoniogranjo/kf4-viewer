import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ---- Scene & Renderer ----
const canvas = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.localClippingEnabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#111419');

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 5000);
camera.position.set(110, 95, 165);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 2400;

// Architectural studio lighting
const hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x3b3530, 0.95);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.35);
keyLight.position.set(220, 380, 180);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x88a8cc, 0.55);
fillLight.position.set(-240, 120, -220);
scene.add(fillLight);

// Reference helpers (10m grid + XYZ axes)
const helpersGroup = new THREE.Group();
const grid = new THREE.GridHelper(1200, 120, 0x3a4354, 0x20252f);
helpersGroup.add(grid);
const axes = new THREE.AxesHelper(24);
helpersGroup.add(axes);
scene.add(helpersGroup);

// Dual horizontal clipping planes (Y-slice)
const clipMinPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 210);
const clipMaxPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 230);
const activeClips = [clipMinPlane, clipMaxPlane];

// Containers
const singleGroup = new THREE.Group();
const worldGroup = new THREE.Group();
const linksGroup = new THREE.Group();
const poiMarkersGroup = new THREE.Group();
scene.add(singleGroup);
scene.add(worldGroup);
scene.add(linksGroup);
scene.add(poiMarkersGroup);
linksGroup.visible = false;

const loader = new GLTFLoader();

// ---- URL Params ----
const params = new URLSearchParams(window.location.search);
const initialMode = params.get('mode') === 'single' ? 'single' : 'world';
const initialMapParam = params.get('map') ? Number(params.get('map')) : null;

// ---- State ----
let mode = initialMode;
let shading = mode === 'single' ? 'vertex' : 'zone';
let doubleSided = true;
let showObjects = true;
let showLabels = true;
let showPois = true;
let showLinks = false;
let showDarkReality = false;
let showVariants = false;
let selectedMapId = null;
let soloMapId = null;

let landmarks = null;
const loadedChunks = new Map(); // id -> { entry, root, archMeshes[], objMeshes[], labelEl, userHidden }
const poiItems = []; // { poi, labelEl, markerMesh }
let singleMeshMeta = null;
let flyAnim = null;
let worldLoadedStarted = false;
let singleLoaded = false;

// ---- Guided Architectural Viewpoints ----
const VIEWPOINTS = {
  overview: { label: 'Whole World Overview', type: 'world' },
  approach: { label: 'Palace of Oath (099)', ids: [99] },
  tower: { label: 'Central Tower Spine', ids: [100, 107, 112] },
  village: { label: 'Village, Mines & Cemetery', ids: [0, 4, 8, 9, 2, 95] },
  forest: { label: "Holy Forest & King's Throne", ids: [13, 14, 6, 7, 41] },
  forge: { label: 'Forge & Lava Caverns', ids: [17, 20, 24, 25] },
  ocean: { label: "Ocean Fortress & Queen's Palace", ids: [26, 27, 28, 21, 22, 23] },
  wind: { label: 'Wind Mansion & Dark Sanctuary', ids: [33, 34, 35, 36, 37, 38] },
  dark: { label: 'The Dark Reality', ids: [39, 40], enableDark: true },
};

// ---- UI Elements ----
const statusLine = document.getElementById('status-line');
const statsReadout = document.getElementById('stats-readout');
const labelsLayer = document.getElementById('labels-layer');
const btnModeWorld = document.getElementById('btn-mode-world');
const btnModeSingle = document.getElementById('btn-mode-single');
const selViewpoint = document.getElementById('sel-viewpoint');
const selShading = document.getElementById('sel-shading');
const btnSide = document.getElementById('btn-side');
const btnObjects = document.getElementById('btn-objects');
const btnGrid = document.getElementById('btn-grid');
const btnLabels = document.getElementById('btn-labels');
const btnPois = document.getElementById('btn-pois');
const btnLinks = document.getElementById('btn-links');
const btnDark = document.getElementById('btn-dark');
const btnVariants = document.getElementById('btn-variants');
const worldExtras = document.getElementById('world-extras');
const elevLegend = document.getElementById('elev-legend');
const btnReset = document.getElementById('btn-reset');
const sliceMin = document.getElementById('slice-min');
const sliceMax = document.getElementById('slice-max');
const sliceReadout = document.getElementById('slice-readout');
const progressWrap = document.getElementById('progress-wrap');
const progressBar = document.getElementById('progress-bar');
const sidebar = document.getElementById('sidebar');
const btnSidebar = document.getElementById('btn-sidebar');
const searchMaps = document.getElementById('search-maps');
const mapList = document.getElementById('map-list');
const btnShowAll = document.getElementById('btn-show-all');
const btnHideAll = document.getElementById('btn-hide-all');
const btnClearSolo = document.getElementById('btn-clear-solo');

// ---- Elevation Color Gradient Helper ----
const ELEV_MIN = -190.0;
const ELEV_MAX = 210.0;
const ELEV_STOPS = [
  new THREE.Color('#2b2d6e'), // deep underground
  new THREE.Color('#2478a8'), // lower levels
  new THREE.Color('#4eb57c'), // mid levels
  new THREE.Color('#e6c656'), // surface / upper city
  new THREE.Color('#e06a3b'), // high peaks / tower top
];

function sampleElevationColor(y, out) {
  const t = THREE.MathUtils.clamp((y - ELEV_MIN) / (ELEV_MAX - ELEV_MIN), 0, 1);
  const scaled = t * (ELEV_STOPS.length - 1);
  const i0 = Math.floor(scaled);
  const i1 = Math.min(i0 + 1, ELEV_STOPS.length - 1);
  const frac = scaled - i0;
  out.lerpColors(ELEV_STOPS[i0], ELEV_STOPS[i1], frac);
}

function ensureGeometryColors(mesh, worldOffsetY) {
  const geom = mesh.geometry;
  if (!geom.userData.origColor && geom.attributes.color) {
    geom.userData.origColor = geom.attributes.color;
  }
  if (!geom.userData.elevColor && geom.attributes.position) {
    const pos = geom.attributes.position;
    const arr = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      sampleElevationColor(pos.getY(i) + worldOffsetY, c);
      arr[i * 3 + 0] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geom.userData.elevColor = new THREE.BufferAttribute(arr, 3);
  }
}

// ---- Material Builder ----
function buildMaterial(zoneColorHex, isObjectMesh = false) {
  const side = doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  if (shading === 'wire') {
    return new THREE.MeshBasicMaterial({
      color: new THREE.Color(isObjectMesh ? '#f2d39b' : zoneColorHex || '#7fa0c4'),
      wireframe: true,
      clippingPlanes: activeClips,
    });
  }
  if (shading === 'elevation') {
    return new THREE.MeshStandardMaterial({
      color: isObjectMesh ? 0xffe4c4 : 0xffffff,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
      side,
      clippingPlanes: activeClips,
    });
  }
  if (shading === 'clay') {
    return new THREE.MeshStandardMaterial({
      color: isObjectMesh ? 0xdfb98f : 0xd0d4dc,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
      side,
      clippingPlanes: activeClips,
    });
  }
  if (shading === 'zone') {
    const base = new THREE.Color(zoneColorHex || '#98a8b8');
    if (isObjectMesh) base.lerp(new THREE.Color('#f7e3ba'), 0.42);
    return new THREE.MeshStandardMaterial({
      color: base,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      flatShading: true,
      side,
      clippingPlanes: activeClips,
    });
  }
  // 'vertex' (PS2 baked vertex lighting)
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
    side,
    clippingPlanes: activeClips,
  });
}

function applyMaterialSet(archMeshes, objMeshes, zoneColorHex, worldOffsetY) {
  const archMat = buildMaterial(zoneColorHex, false);
  const objMat = buildMaterial(zoneColorHex, true);
  const apply = (meshes, mat) => {
    for (const m of meshes) {
      ensureGeometryColors(m, worldOffsetY);
      if (shading === 'elevation' && m.geometry.userData.elevColor) {
        m.geometry.setAttribute('color', m.geometry.userData.elevColor);
      } else if (m.geometry.userData.origColor) {
        m.geometry.setAttribute('color', m.geometry.userData.origColor);
      }
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
        else m.material.dispose();
      }
      m.material = mat;
    }
  };
  apply(archMeshes, archMat);
  apply(objMeshes, objMat);
  for (const m of objMeshes) m.visible = showObjects;
}

function refreshAllMaterials() {
  if (singleMeshMeta) {
    applyMaterialSet(singleMeshMeta.archMeshes, singleMeshMeta.objMeshes, '#c7b28a', 0);
  }
  for (const chunk of loadedChunks.values()) {
    applyMaterialSet(chunk.archMeshes, chunk.objMeshes, chunk.entry.zoneColor, chunk.entry.worldOffset[1]);
  }
  elevLegend.classList.toggle('hidden', shading !== 'elevation');
  if (shading === 'vertex') {
    hemiLight.intensity = 1.35;
    keyLight.intensity = 1.15;
  } else {
    hemiLight.intensity = 0.95;
    keyLight.intensity = 1.35;
  }
}

function splitArchAndObjectMeshes(root) {
  const archMeshes = [];
  const objMeshes = [];
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    let isObj = false;
    let p = obj;
    while (p) {
      if (p.name && p.name.toLowerCase() === 'objects') {
        isObj = true;
        break;
      }
      p = p.parent;
    }
    if (isObj) objMeshes.push(obj);
    else archMeshes.push(obj);
  });
  return { archMeshes, objMeshes };
}

function computeMeshStats(meshes) {
  let verts = 0;
  let tris = 0;
  for (const m of meshes) {
    const g = m.geometry;
    if (g.attributes.position) verts += g.attributes.position.count;
    if (g.index) tris += g.index.count / 3;
    else if (g.attributes.position) tris += g.attributes.position.count / 3;
  }
  return { verts, tris: Math.round(tris) };
}

function updateStatsReadout() {
  if (mode === 'single' && singleMeshMeta) {
    const b = singleMeshMeta.box;
    const size = new THREE.Vector3();
    b.getSize(size);
    const meshes = showObjects
      ? [...singleMeshMeta.archMeshes, ...singleMeshMeta.objMeshes]
      : singleMeshMeta.archMeshes;
    const s = computeMeshStats(meshes);
    statsReadout.textContent =
      `099.map · Verts: ${s.verts.toLocaleString()} · Tris: ${s.tris.toLocaleString()} · ` +
      `Size: ${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)} m`;
    return;
  }
  let verts = 0;
  let tris = 0;
  let visibleCount = 0;
  for (const chunk of loadedChunks.values()) {
    if (chunk.root.visible) {
      visibleCount++;
      const st = chunk.entry.stats;
      if (st) {
        verts += showObjects ? st.vertices : st.archVerts ?? st.vertices;
        tris += showObjects ? st.triangles : st.archTris ?? st.triangles;
      }
    }
  }
  statsReadout.textContent =
    `Visible: ${visibleCount}/${loadedChunks.size} maps · ` +
    `Verts: ${verts.toLocaleString()} · Tris: ${tris.toLocaleString()}` +
    (showObjects ? '' : ' (arch only)');
}

// ---- Camera Framing & Smooth Fly ----
function frameBox(box, instant = false, dirVec = null) {
  if (!box || box.isEmpty()) return;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 12);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.15;
  const dir = (dirVec ? dirVec.clone() : new THREE.Vector3(0.55, 0.45, 0.7)).normalize();
  const targetPos = center.clone().addScaledVector(dir, dist);

  if (instant) {
    camera.position.copy(targetPos);
    controls.target.copy(center);
    controls.update();
    flyAnim = null;
  } else {
    flyAnim = {
      startPos: camera.position.clone(),
      endPos: targetPos,
      startTarget: controls.target.clone(),
      endTarget: center,
      t: 0,
      dur: 0.7,
    };
  }
}

function flyToPoint(pt, radius = 32) {
  const center = new THREE.Vector3(pt[0], pt[1], pt[2]);
  const dir = new THREE.Vector3(0.55, 0.5, 0.65).normalize();
  const targetPos = center.clone().addScaledVector(dir, radius * 1.7);
  flyAnim = {
    startPos: camera.position.clone(),
    endPos: targetPos,
    startTarget: controls.target.clone(),
    endTarget: center,
    t: 0,
    dur: 0.65,
  };
}

function computeCombinedBox(ids) {
  const box = new THREE.Box3();
  if (!landmarks) return box;
  const byId = new Map(landmarks.maps.map((m) => [m.id, m]));
  for (const id of ids) {
    const e = byId.get(id);
    if (!e || !e.bbox) continue;
    box.expandByPoint(new THREE.Vector3(...e.bbox.min));
    box.expandByPoint(new THREE.Vector3(...e.bbox.max));
  }
  return box;
}

function flyToMap(id) {
  const chunk = loadedChunks.get(id);
  if (!chunk || !chunk.entry.bbox) return;
  selectedMapId = id;
  renderSidebar();
  const b = new THREE.Box3(
    new THREE.Vector3(...chunk.entry.bbox.min),
    new THREE.Vector3(...chunk.entry.bbox.max)
  );
  frameBox(b, false);
}

// ---- Load Test Room (Single Mode) ----
function loadTestRoom() {
  if (singleLoaded) {
    if (singleMeshMeta) frameBox(singleMeshMeta.box, true);
    statusLine.textContent = 'Test Room ready (099.map — Palace of Oath Exterior)';
    updateStatsReadout();
    return;
  }
  singleLoaded = true;
  statusLine.textContent = 'Loading ./test_room.glb…';
  loader.load(
    './test_room.glb',
    (gltf) => {
      const root = gltf.scene;
      const { archMeshes, objMeshes } = splitArchAndObjectMeshes(root);
      applyMaterialSet(archMeshes, objMeshes, '#c7b28a', 0);
      singleGroup.add(root);
      const box = new THREE.Box3().setFromObject(root);
      singleMeshMeta = { root, archMeshes, objMeshes, box };
      if (mode === 'single') {
        frameBox(box, true);
        statusLine.textContent = 'Test Room ready (099.map — Palace of Oath Exterior)';
        updateStatsReadout();
      }
    },
    undefined,
    (err) => {
      console.error(err);
      statusLine.textContent = 'Failed to load ./test_room.glb (run via http server)';
    }
  );
}

// ---- Load Landmarks, Graph Overlay & POIs ----
async function ensureLandmarks() {
  if (landmarks) return landmarks;
  const resp = await fetch('./landmarks.json');
  landmarks = await resp.json();
  buildLinksOverlay();
  buildPoisOverlay();
  renderSidebar();
  return landmarks;
}

function buildLinksOverlay() {
  while (linksGroup.children.length) linksGroup.remove(linksGroup.children[0]);
  if (!landmarks) return;
  const byId = new Map(landmarks.maps.map((m) => [m.id, m]));
  const normalPts = [];
  const seamPts = [];
  const warpPts = [];

  for (const link of landmarks.links) {
    const a = byId.get(link.a);
    const b = byId.get(link.b);
    if (!a || !b) continue;
    if (a.variantOf !== null || b.variantOf !== null) continue;
    const pa = a.anchor || a.playerStart;
    const pb = b.anchor || b.playerStart;
    const target = link.isWarp ? warpPts : link.isSeam ? seamPts : normalPts;
    target.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
  }

  const addLines = (pts, color, opacity) => {
    if (!pts.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    linksGroup.add(new THREE.LineSegments(g, m));
  };

  addLines(normalPts, 0x8fb8e6, 0.72);
  addLines(seamPts, 0xf59e0b, 0.95);
  addLines(warpPts, 0xf43f5e, 0.85);
}

function buildPoisOverlay() {
  while (poiMarkersGroup.children.length) poiMarkersGroup.remove(poiMarkersGroup.children[0]);
  for (const item of poiItems) item.labelEl.remove();
  poiItems.length = 0;

  if (!landmarks?.pois) return;
  const saveGeom = new THREE.OctahedronGeometry(2.0, 0);
  const bossGeom = new THREE.OctahedronGeometry(3.2, 0);
  const saveMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  const bossMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

  for (const poi of landmarks.pois) {
    const isBoss = poi.type === 'boss';
    const mesh = new THREE.Mesh(isBoss ? bossGeom : saveGeom, isBoss ? bossMat : saveMat);
    mesh.position.set(poi.position[0], poi.position[1], poi.position[2]);
    poiMarkersGroup.add(mesh);

    const el = document.createElement('div');
    el.className = `poi-label ${poi.type}`;
    el.innerHTML = `<span class="diamond"></span><span>${poi.name}</span>`;
    el.title = `${poi.type === 'boss' ? 'Boss' : 'Save Point'} (Map ${String(poi.mapId).padStart(3, '0')})`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedMapId = poi.mapId;
      flyToPoint(poi.position, isBoss ? 36 : 24);
      renderSidebar();
    });
    labelsLayer.appendChild(el);
    poiItems.push({ poi, labelEl: el, markerMesh: mesh });
  }
}

function shouldEntryBeVisible(entry) {
  if (soloMapId !== null) return entry.id === soloMapId;
  if (entry.component === 1 && !showDarkReality) return false;
  if (entry.variantOf !== null && !showVariants) return false;
  return true;
}

async function loadWorldChunks() {
  if (worldLoadedStarted) {
    syncChunkVisibility();
    updateStatsReadout();
    return;
  }
  worldLoadedStarted = true;
  await ensureLandmarks();

  // Frame 099 immediately while chunks stream outward around it in BFS order
  const startBox = computeCombinedBox([initialMapParam ?? 99]);
  if (!startBox.isEmpty()) frameBox(startBox, true);

  progressWrap.classList.remove('hidden');
  const queue = landmarks.maps; // Already sorted in BFS extraction order
  let done = 0;
  const concurrency = 4;
  let idx = 0;

  async function worker() {
    while (idx < queue.length) {
      const entry = queue[idx++];
      try {
        const gltf = await loader.loadAsync(`./maps/${entry.file}`);
        const root = gltf.scene;
        root.position.set(entry.worldOffset[0], entry.worldOffset[1], entry.worldOffset[2]);
        const { archMeshes, objMeshes } = splitArchAndObjectMeshes(root);
        applyMaterialSet(archMeshes, objMeshes, entry.zoneColor, entry.worldOffset[1]);

        const labelEl = document.createElement('div');
        labelEl.className = 'landmark-label';
        labelEl.innerHTML =
          `<span class="dot" style="background:${entry.zoneColor}"></span>` +
          `<span class="tag">${String(entry.id).padStart(3, '0')}</span>` +
          `<span>${entry.name}</span>`;
        labelEl.addEventListener('click', (e) => {
          e.stopPropagation();
          flyToMap(entry.id);
        });
        labelsLayer.appendChild(labelEl);

        const vis = shouldEntryBeVisible(entry);
        root.visible = vis;
        worldGroup.add(root);
        loadedChunks.set(entry.id, {
          entry,
          root,
          archMeshes,
          objMeshes,
          labelEl,
          userHidden: false,
        });
      } catch (err) {
        console.warn(`Failed to load map ${entry.file}:`, err);
      } finally {
        done++;
        progressBar.style.width = `${(done / queue.length) * 100}%`;
        statusLine.textContent = `Loading world: ${done}/${queue.length} (${entry.name})`;
        updateStatsReadout();
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  progressWrap.classList.add('hidden');
  const totals = landmarks.totals;
  statusLine.textContent = `Full World ready (${loadedChunks.size} maps · ${(totals.bytes / 1024 / 1024).toFixed(1)} MB)`;
  syncChunkVisibility();
  updateStatsReadout();

  if (initialMapParam !== null && loadedChunks.has(initialMapParam)) {
    flyToMap(initialMapParam);
  } else if (landmarks?.worldBounds) {
    const wb = new THREE.Box3(
      new THREE.Vector3(...landmarks.worldBounds.min),
      new THREE.Vector3(...landmarks.worldBounds.max)
    );
    frameBox(wb, false);
  }
}

function syncChunkVisibility() {
  for (const chunk of loadedChunks.values()) {
    if (soloMapId !== null) {
      chunk.root.visible = chunk.entry.id === soloMapId;
    } else {
      const allowed = shouldEntryBeVisible(chunk.entry);
      chunk.root.visible = allowed && !chunk.userHidden;
    }
  }
  btnClearSolo.classList.toggle('hidden', soloMapId === null);
  renderSidebar();
}

// ---- Sidebar Rendering ----
function renderSidebar() {
  if (!landmarks) return;
  const q = searchMaps.value.trim().toLowerCase();
  const byZone = new Map();
  for (const entry of landmarks.maps) {
    if (q) {
      const hay = `${String(entry.id).padStart(3, '0')} ${entry.name} ${entry.zone}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    if (!byZone.has(entry.zone)) byZone.set(entry.zone, []);
    byZone.get(entry.zone).push(entry);
  }

  mapList.innerHTML = '';
  for (const [zone, entries] of byZone.entries()) {
    const zh = document.createElement('div');
    zh.className = 'zone-header';

    const zcb = document.createElement('input');
    zcb.type = 'checkbox';
    const anyVis = entries.some((e) => {
      const ch = loadedChunks.get(e.id);
      return ch ? ch.root.visible : shouldEntryBeVisible(e);
    });
    zcb.checked = anyVis;
    zcb.title = `Toggle all maps in ${zone}`;
    zcb.addEventListener('click', (e) => {
      e.stopPropagation();
      soloMapId = null;
      for (const en of entries) {
        const ch = loadedChunks.get(en.id);
        if (ch) ch.userHidden = !zcb.checked;
        if (en.component === 1 && zcb.checked) {
          showDarkReality = true;
          btnDark.classList.add('active');
        }
      }
      syncChunkVisibility();
      updateStatsReadout();
    });

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = entries[0].zoneColor;

    const label = document.createElement('span');
    label.textContent = `${zone} (${entries.length})`;

    zh.append(zcb, dot, label);
    mapList.appendChild(zh);

    for (const entry of entries) {
      const chunk = loadedChunks.get(entry.id);
      const item = document.createElement('div');
      item.className = 'map-item' + (selectedMapId === entry.id ? ' selected' : '');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = chunk ? chunk.root.visible : shouldEntryBeVisible(entry);
      cb.addEventListener('click', (e) => {
        e.stopPropagation();
        soloMapId = null;
        if (chunk) {
          chunk.userHidden = !cb.checked;
          if (entry.component === 1 && cb.checked) {
            showDarkReality = true;
            btnDark.classList.add('active');
          }
          if (entry.variantOf !== null && cb.checked) {
            showVariants = true;
            btnVariants.classList.add('active');
          }
          syncChunkVisibility();
          updateStatsReadout();
        }
      });

      const ord = document.createElement('span');
      ord.className = 'ord';
      ord.textContent = entry.order;

      const mid = document.createElement('span');
      mid.className = 'mid';
      mid.textContent = String(entry.id).padStart(3, '0');

      const mname = document.createElement('span');
      mname.className = 'mname';
      mname.textContent = entry.name;
      mname.title = `${entry.name} · Order #${entry.order} · Depth ${entry.depth} · Parent ${entry.parent ?? 'ROOT'}`;

      const solo = document.createElement('button');
      solo.className = 'solo-btn' + (soloMapId === entry.id ? ' active' : '');
      solo.textContent = '◎';
      solo.title = soloMapId === entry.id ? 'Exit Solo' : 'Solo this map';
      solo.addEventListener('click', (e) => {
        e.stopPropagation();
        soloMapId = soloMapId === entry.id ? null : entry.id;
        syncChunkVisibility();
        updateStatsReadout();
        if (soloMapId !== null) flyToMap(entry.id);
      });

      item.append(cb, ord, mid, mname, solo);
      item.addEventListener('click', () => {
        if (mode !== 'world') switchMode('world');
        if (chunk && !chunk.root.visible) {
          soloMapId = null;
          chunk.userHidden = false;
          if (entry.component === 1) {
            showDarkReality = true;
            btnDark.classList.add('active');
          }
          if (entry.variantOf !== null) {
            showVariants = true;
            btnVariants.classList.add('active');
          }
          syncChunkVisibility();
          updateStatsReadout();
        }
        flyToMap(entry.id);
      });
      mapList.appendChild(item);
    }
  }
}

// ---- Mode Switch ----
async function switchMode(newMode) {
  mode = newMode;
  btnModeSingle.classList.toggle('active', mode === 'single');
  btnModeWorld.classList.toggle('active', mode === 'world');
  worldExtras.classList.toggle('hidden', mode !== 'world');
  selViewpoint.parentElement.classList.toggle('hidden', mode !== 'world');

  if (mode === 'single') {
    singleGroup.visible = true;
    worldGroup.visible = false;
    linksGroup.visible = false;
    poiMarkersGroup.visible = false;
    labelsLayer.style.display = 'none';
    sidebar.classList.add('collapsed');
    shading = 'vertex';
    selShading.value = 'vertex';
    loadTestRoom();
    refreshAllMaterials();
    updateStatsReadout();
  } else {
    singleGroup.visible = false;
    worldGroup.visible = true;
    linksGroup.visible = showLinks;
    poiMarkersGroup.visible = showPois;
    labelsLayer.style.display = showLabels || showPois ? 'block' : 'none';
    shading = 'zone';
    selShading.value = 'zone';
    sidebar.classList.remove('collapsed');
    await loadWorldChunks();
    refreshAllMaterials();
  }
}

// ---- Controls Wiring ----
btnModeSingle.addEventListener('click', () => switchMode('single'));
btnModeWorld.addEventListener('click', () => switchMode('world'));

selViewpoint.addEventListener('change', () => {
  const vp = VIEWPOINTS[selViewpoint.value];
  if (!vp) return;
  if (mode !== 'world') switchMode('world');
  if (vp.enableDark && !showDarkReality) {
    showDarkReality = true;
    btnDark.classList.add('active');
    syncChunkVisibility();
    updateStatsReadout();
  }
  if (vp.type === 'world' && landmarks?.worldBounds) {
    frameBox(
      new THREE.Box3(
        new THREE.Vector3(...landmarks.worldBounds.min),
        new THREE.Vector3(...landmarks.worldBounds.max)
      ),
      false
    );
  } else if (vp.ids) {
    const b = computeCombinedBox(vp.ids);
    if (!b.isEmpty()) frameBox(b, false);
  }
});

selShading.addEventListener('change', () => {
  shading = selShading.value;
  refreshAllMaterials();
});

btnSide.addEventListener('click', () => {
  doubleSided = !doubleSided;
  btnSide.classList.toggle('active', doubleSided);
  btnSide.textContent = doubleSided ? 'Double-Sided' : 'Cutaway (Front)';
  refreshAllMaterials();
});

btnObjects.addEventListener('click', () => {
  showObjects = !showObjects;
  btnObjects.classList.toggle('active', showObjects);
  if (singleMeshMeta) {
    for (const m of singleMeshMeta.objMeshes) m.visible = showObjects;
  }
  for (const chunk of loadedChunks.values()) {
    for (const m of chunk.objMeshes) m.visible = showObjects;
  }
  updateStatsReadout();
});

btnGrid.addEventListener('click', () => {
  helpersGroup.visible = !helpersGroup.visible;
  btnGrid.classList.toggle('active', helpersGroup.visible);
});

btnLabels.addEventListener('click', () => {
  showLabels = !showLabels;
  btnLabels.classList.toggle('active', showLabels);
  labelsLayer.style.display = mode === 'world' && (showLabels || showPois) ? 'block' : 'none';
});

btnPois.addEventListener('click', () => {
  showPois = !showPois;
  btnPois.classList.toggle('active', showPois);
  poiMarkersGroup.visible = mode === 'world' && showPois;
  labelsLayer.style.display = mode === 'world' && (showLabels || showPois) ? 'block' : 'none';
});

btnLinks.addEventListener('click', () => {
  showLinks = !showLinks;
  btnLinks.classList.toggle('active', showLinks);
  linksGroup.visible = mode === 'world' && showLinks;
});

btnDark.addEventListener('click', () => {
  showDarkReality = !showDarkReality;
  btnDark.classList.toggle('active', showDarkReality);
  syncChunkVisibility();
  updateStatsReadout();
});

btnVariants.addEventListener('click', () => {
  showVariants = !showVariants;
  btnVariants.classList.toggle('active', showVariants);
  syncChunkVisibility();
  updateStatsReadout();
});

btnSidebar.addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
});

searchMaps.addEventListener('input', renderSidebar);

btnShowAll.addEventListener('click', () => {
  soloMapId = null;
  for (const chunk of loadedChunks.values()) chunk.userHidden = false;
  syncChunkVisibility();
  updateStatsReadout();
});

btnHideAll.addEventListener('click', () => {
  soloMapId = null;
  for (const chunk of loadedChunks.values()) chunk.userHidden = true;
  syncChunkVisibility();
  updateStatsReadout();
});

btnClearSolo.addEventListener('click', () => {
  soloMapId = null;
  syncChunkVisibility();
  updateStatsReadout();
});

function updateSlice() {
  let lo = Number(sliceMin.value);
  let hi = Number(sliceMax.value);
  if (lo > hi) [lo, hi] = [hi, lo];
  clipMinPlane.constant = -lo;
  clipMaxPlane.constant = hi;
  sliceReadout.textContent = lo <= -210 && hi >= 230 ? 'ALL' : `${lo}m .. ${hi}m`;
}
sliceMin.addEventListener('input', updateSlice);
sliceMax.addEventListener('input', updateSlice);

function resetCamera() {
  if (mode === 'single' && singleMeshMeta) {
    frameBox(singleMeshMeta.box, false);
  } else if (landmarks?.worldBounds) {
    selViewpoint.value = 'overview';
    frameBox(
      new THREE.Box3(
        new THREE.Vector3(...landmarks.worldBounds.min),
        new THREE.Vector3(...landmarks.worldBounds.max)
      ),
      false
    );
  }
}
btnReset.addEventListener('click', resetCamera);

// ---- Keyboard Free-Fly (WASD/QE + Shift + R + Tab) ----
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k === 'r') resetCamera();
  if (e.key === 'Tab') {
    e.preventDefault();
    sidebar.classList.toggle('collapsed');
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

const fwdVec = new THREE.Vector3();
const rightVec = new THREE.Vector3();
const moveVec = new THREE.Vector3();

function applyFreeFly(dt) {
  if (keys.size === 0) return;
  const speed = (keys.has('shift') ? 260 : 75) * dt;
  camera.getWorldDirection(fwdVec);
  rightVec.crossVectors(fwdVec, camera.up).normalize();
  moveVec.set(0, 0, 0);
  if (keys.has('w')) moveVec.addScaledVector(fwdVec, speed);
  if (keys.has('s')) moveVec.addScaledVector(fwdVec, -speed);
  if (keys.has('d')) moveVec.addScaledVector(rightVec, speed);
  if (keys.has('a')) moveVec.addScaledVector(rightVec, -speed);
  if (keys.has('e')) moveVec.y += speed;
  if (keys.has('q')) moveVec.y -= speed;
  if (moveVec.lengthSq() > 0) {
    flyAnim = null;
    camera.position.add(moveVec);
    controls.target.add(moveVec);
  }
}

// ---- Floating Labels & POIs Projection ----
const projVec = new THREE.Vector3();
function updateLabels() {
  if (mode !== 'world' || (!showLabels && !showPois)) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const camPos = camera.position;
  const placed = [];

  // 1. POIs first (higher priority when visible — bosses first, then save points)
  for (const item of poiItems) {
    const ch = loadedChunks.get(item.poi.mapId);
    const mapVis = ch ? ch.root.visible : (item.poi.component === 0 || showDarkReality);
    if (!showPois || !mapVis) {
      item.labelEl.style.display = 'none';
      item.markerMesh.visible = false;
      continue;
    }
    item.markerMesh.visible = true;
    const p = item.poi.position;
    projVec.set(p[0], p[1] + 2.2, p[2]);
    const dist = camPos.distanceTo(projVec);
    projVec.project(camera);
    if (projVec.z < -1 || projVec.z > 1 || projVec.x < -1.05 || projVec.x > 1.05 || projVec.y < -1.05 || projVec.y > 1.05) {
      item.labelEl.style.display = 'none';
      continue;
    }
    const x = (projVec.x * 0.5 + 0.5) * w;
    const y = (-projVec.y * 0.5 + 0.5) * h;
    // Hide save-point text labels when very far out (keep 3D diamond visible!)
    if (item.poi.type === 'save' && dist > 480) {
      item.labelEl.style.display = 'none';
      continue;
    }
    let collide = false;
    if (item.poi.type !== 'boss') {
      for (const pl of placed) {
        if (Math.abs(x - pl.x) < 95 && Math.abs(y - pl.y) < 18) {
          collide = true;
          break;
        }
      }
    }
    if (collide) {
      item.labelEl.style.display = 'none';
    } else {
      item.labelEl.style.display = 'flex';
      item.labelEl.style.left = `${x}px`;
      item.labelEl.style.top = `${y}px`;
      placed.push({ x, y });
    }
  }

  // 2. Area Labels
  if (!showLabels) {
    for (const chunk of loadedChunks.values()) chunk.labelEl.style.display = 'none';
    return;
  }
  const items = [];
  for (const chunk of loadedChunks.values()) {
    if (!chunk.root.visible) {
      chunk.labelEl.style.display = 'none';
      continue;
    }
    const a = chunk.entry.anchor || chunk.entry.playerStart;
    projVec.set(a[0], a[1], a[2]);
    const dist = camPos.distanceTo(projVec);
    projVec.project(camera);
    if (projVec.z < -1 || projVec.z > 1 || projVec.x < -1.05 || projVec.x > 1.05 || projVec.y < -1.05 || projVec.y > 1.05) {
      chunk.labelEl.style.display = 'none';
      continue;
    }
    items.push({
      chunk,
      dist,
      x: (projVec.x * 0.5 + 0.5) * w,
      y: (-projVec.y * 0.5 + 0.5) * h,
    });
  }

  items.sort((a, b) => a.dist - b.dist);
  for (const it of items) {
    const isSelected = it.chunk.entry.id === selectedMapId;
    let collide = false;
    if (!isSelected) {
      for (const pl of placed) {
        if (Math.abs(it.x - pl.x) < 120 && Math.abs(it.y - pl.y) < 21) {
          collide = true;
          break;
        }
      }
    }
    if (collide) {
      it.chunk.labelEl.style.display = 'none';
    } else {
      it.chunk.labelEl.style.display = 'flex';
      it.chunk.labelEl.style.left = `${it.x}px`;
      it.chunk.labelEl.style.top = `${it.y}px`;
      it.chunk.labelEl.style.opacity = it.dist > 700 ? '0.68' : '1.0';
      placed.push({ x: it.x, y: it.y });
    }
  }
}

// ---- Resize & Animation Loop ----
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (flyAnim) {
    flyAnim.t += dt / flyAnim.dur;
    const u = Math.min(flyAnim.t, 1);
    const ease = 1 - Math.pow(1 - u, 3);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, ease);
    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, ease);
    if (u >= 1) flyAnim = null;
  } else {
    applyFreeFly(dt);
  }

  controls.update();
  renderer.render(scene, camera);
  updateLabels();
}

// Boot according to URL param (defaults to Full World!)
switchMode(mode);
animate();
