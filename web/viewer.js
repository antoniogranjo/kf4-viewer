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
scene.background = new THREE.Color('#14171d');

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 4000);
camera.position.set(110, 95, 165);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 1800;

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
const grid = new THREE.GridHelper(1000, 100, 0x3b4454, 0x232833);
helpersGroup.add(grid);
const axes = new THREE.AxesHelper(20);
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
scene.add(singleGroup);
scene.add(worldGroup);
scene.add(linksGroup);
worldGroup.visible = false;
linksGroup.visible = false;

const loader = new GLTFLoader();

// ---- State ----
let mode = 'single'; // 'single' | 'world'
let shading = 'vertex'; // 'vertex' | 'zone' | 'clay' | 'wire'
let doubleSided = true;
let showLabels = true;
let showLinks = false;
let showDarkReality = false;
let showVariants = false;
let selectedMapId = null;

let landmarks = null;
const loadedChunks = new Map(); // id -> { entry, root, meshes[], labelEl, visible }
let singleMeshMeta = null;
let flyAnim = null;
let worldLoadedStarted = false;

// ---- UI Elements ----
const statusLine = document.getElementById('status-line');
const statsReadout = document.getElementById('stats-readout');
const labelsLayer = document.getElementById('labels-layer');
const btnModeSingle = document.getElementById('btn-mode-single');
const btnModeWorld = document.getElementById('btn-mode-world');
const selShading = document.getElementById('sel-shading');
const btnSide = document.getElementById('btn-side');
const btnGrid = document.getElementById('btn-grid');
const btnLabels = document.getElementById('btn-labels');
const btnLinks = document.getElementById('btn-links');
const btnDark = document.getElementById('btn-dark');
const btnVariants = document.getElementById('btn-variants');
const worldExtras = document.getElementById('world-extras');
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

// ---- Material builder ----
function buildMaterial(zoneColorHex) {
  const side = doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  if (shading === 'wire') {
    return new THREE.MeshBasicMaterial({
      color: new THREE.Color(zoneColorHex || '#7fa0c4'),
      wireframe: true,
      clippingPlanes: activeClips,
    });
  }
  if (shading === 'clay') {
    return new THREE.MeshStandardMaterial({
      color: 0xd0d4dc,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true,
      side,
      clippingPlanes: activeClips,
    });
  }
  if (shading === 'zone') {
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(zoneColorHex || '#98a8b8'),
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      flatShading: true,
      side,
      clippingPlanes: activeClips,
    });
  }
  // 'vertex' (PS2 baked vertex lighting, readable architectural contrast)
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

function applyMaterialToGroup(meshes, zoneColorHex) {
  const mat = buildMaterial(zoneColorHex);
  for (const m of meshes) {
    if (m.material) {
      if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
      else m.material.dispose();
    }
    m.material = mat;
  }
}

function refreshAllMaterials() {
  if (singleMeshMeta) {
    applyMaterialToGroup(singleMeshMeta.meshes, '#c7b28a');
  }
  for (const chunk of loadedChunks.values()) {
    applyMaterialToGroup(chunk.meshes, chunk.entry.zoneColor);
  }
  // Adjust lighting slightly so vertex colors match PS2 brightness nicely
  if (shading === 'vertex') {
    hemiLight.intensity = 1.35;
    keyLight.intensity = 1.15;
  } else {
    hemiLight.intensity = 0.95;
    keyLight.intensity = 1.35;
  }
}

function collectMeshes(root) {
  const out = [];
  root.traverse((obj) => {
    if (obj.isMesh) out.push(obj);
  });
  return out;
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
    statsReadout.textContent =
      `099.map · Verts: ${singleMeshMeta.stats.verts.toLocaleString()} · ` +
      `Tris: ${singleMeshMeta.stats.tris.toLocaleString()} · ` +
      `Size: ${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)} m`;
    return;
  }
  let verts = 0;
  let tris = 0;
  let visibleCount = 0;
  for (const chunk of loadedChunks.values()) {
    if (chunk.root.visible) {
      visibleCount++;
      verts += chunk.entry.stats?.vertices || 0;
      tris += chunk.entry.stats?.triangles || 0;
    }
  }
  statsReadout.textContent =
    `Visible: ${visibleCount}/${loadedChunks.size} maps · ` +
    `Verts: ${verts.toLocaleString()} · Tris: ${tris.toLocaleString()}`;
}

// ---- Camera Framing & Smooth Fly ----
function frameBox(box, instant = false) {
  if (!box || box.isEmpty()) return;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 10);
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.15;
  const dir = new THREE.Vector3(0.55, 0.45, 0.7).normalize();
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
      dur: 0.65,
    };
  }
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

// ---- Load Test Room (Phase 1 default) ----
function loadTestRoom() {
  statusLine.textContent = 'Loading ./test_room.glb…';
  loader.load(
    './test_room.glb',
    (gltf) => {
      const root = gltf.scene;
      const meshes = collectMeshes(root);
      applyMaterialToGroup(meshes, '#c7b28a');
      singleGroup.add(root);
      const box = new THREE.Box3().setFromObject(root);
      const stats = computeMeshStats(meshes);
      singleMeshMeta = { root, meshes, box, stats };
      frameBox(box, true);
      statusLine.textContent = 'Test Room ready (099.map — Palace of Oath Exterior)';
      updateStatsReadout();
    },
    undefined,
    (err) => {
      console.error(err);
      statusLine.textContent = 'Failed to load ./test_room.glb (run via http server)';
    }
  );
}

// ---- Load Landmarks JSON & World Graph ----
async function ensureLandmarks() {
  if (landmarks) return landmarks;
  const resp = await fetch('./landmarks.json');
  landmarks = await resp.json();
  buildLinksOverlay();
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
    // Skip duplicate Forge variant edges in graph lines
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

  addLines(normalPts, 0x8fb8e6, 0.7);
  addLines(seamPts, 0xf59e0b, 0.95);
  addLines(warpPts, 0xd96b96, 0.85);
}

function shouldEntryBeVisible(entry) {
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

  progressWrap.classList.remove('hidden');
  const queue = landmarks.maps; // Already sorted in BFS extraction order!
  let done = 0;

  // Stream with bounded concurrency (4 at a time) so browser stays snappy
  const concurrency = 4;
  let idx = 0;

  async function worker() {
    while (idx < queue.length) {
      const entry = queue[idx++];
      try {
        const gltf = await loader.loadAsync(`./maps/${entry.file}`);
        const root = gltf.scene;
        root.position.set(entry.worldOffset[0], entry.worldOffset[1], entry.worldOffset[2]);
        const meshes = collectMeshes(root);
        applyMaterialToGroup(meshes, entry.zoneColor);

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
          meshes,
          labelEl,
          userHidden: false,
        });
      } catch (err) {
        console.warn(`Failed to load map ${entry.file}:`, err);
      } finally {
        done++;
        progressBar.style.width = `${(done / queue.length) * 100}%`;
        statusLine.textContent = `Loading world: ${done}/${queue.length} maps (${entry.name})`;
        updateStatsReadout();
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  progressWrap.classList.add('hidden');
  statusLine.textContent = `Full World ready (${loadedChunks.size} maps loaded in BFS order)`;
  syncChunkVisibility();
  updateStatsReadout();
}

function syncChunkVisibility() {
  for (const chunk of loadedChunks.values()) {
    const allowed = shouldEntryBeVisible(chunk.entry);
    chunk.root.visible = allowed && !chunk.userHidden;
  }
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
    zh.innerHTML = `<span class="dot" style="background:${entries[0].zoneColor}"></span>${zone} (${entries.length})`;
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
        if (chunk) {
          chunk.userHidden = !cb.checked;
          chunk.root.visible = cb.checked;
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
      mname.title = `${entry.name} (Depth ${entry.depth}, Parent ${entry.parent ?? 'ROOT'})`;

      item.append(cb, ord, mid, mname);
      item.addEventListener('click', () => {
        if (mode !== 'world') switchMode('world');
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

  if (mode === 'single') {
    singleGroup.visible = true;
    worldGroup.visible = false;
    linksGroup.visible = false;
    labelsLayer.style.display = 'none';
    shading = 'vertex';
    selShading.value = 'vertex';
    refreshAllMaterials();
    if (singleMeshMeta) {
      frameBox(singleMeshMeta.box, true);
      statusLine.textContent = 'Test Room ready (099.map — Palace of Oath Exterior)';
    }
    updateStatsReadout();
  } else {
    singleGroup.visible = false;
    worldGroup.visible = true;
    linksGroup.visible = showLinks;
    labelsLayer.style.display = showLabels ? 'block' : 'none';
    shading = 'zone';
    selShading.value = 'zone';
    sidebar.classList.remove('collapsed');
    await loadWorldChunks();
    refreshAllMaterials();
    if (landmarks?.worldBounds) {
      const wb = new THREE.Box3(
        new THREE.Vector3(...landmarks.worldBounds.min),
        new THREE.Vector3(...landmarks.worldBounds.max)
      );
      frameBox(wb, false);
    }
  }
}

// ---- Controls Wiring ----
btnModeSingle.addEventListener('click', () => switchMode('single'));
btnModeWorld.addEventListener('click', () => switchMode('world'));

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

btnGrid.addEventListener('click', () => {
  helpersGroup.visible = !helpersGroup.visible;
  btnGrid.classList.toggle('active', helpersGroup.visible);
});

btnLabels.addEventListener('click', () => {
  showLabels = !showLabels;
  btnLabels.classList.toggle('active', showLabels);
  labelsLayer.style.display = mode === 'world' && showLabels ? 'block' : 'none';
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
  for (const chunk of loadedChunks.values()) chunk.userHidden = false;
  syncChunkVisibility();
  updateStatsReadout();
});

btnHideAll.addEventListener('click', () => {
  for (const chunk of loadedChunks.values()) chunk.userHidden = true;
  syncChunkVisibility();
  updateStatsReadout();
});

function updateSlice() {
  let lo = Number(sliceMin.value);
  let hi = Number(sliceMax.value);
  if (lo > hi) {
    [lo, hi] = [hi, lo];
  }
  clipMinPlane.constant = -lo;
  clipMaxPlane.constant = hi;
  if (lo <= -210 && hi >= 230) {
    sliceReadout.textContent = 'ALL';
  } else {
    sliceReadout.textContent = `${lo}m .. ${hi}m`;
  }
}
sliceMin.addEventListener('input', updateSlice);
sliceMax.addEventListener('input', updateSlice);

function resetCamera() {
  if (mode === 'single' && singleMeshMeta) {
    frameBox(singleMeshMeta.box, false);
  } else if (landmarks?.worldBounds) {
    const wb = new THREE.Box3(
      new THREE.Vector3(...landmarks.worldBounds.min),
      new THREE.Vector3(...landmarks.worldBounds.max)
    );
    frameBox(wb, false);
  }
}
btnReset.addEventListener('click', resetCamera);

// ---- Keyboard Free-Fly (WASD/QE + Shift + R) ----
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

// ---- Floating Labels Projection ----
const projVec = new THREE.Vector3();
function updateLabels() {
  if (mode !== 'world' || !showLabels) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const camPos = camera.position;

  // Compute distances and declutter slightly when zoomed far out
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

  // Sort nearest first so closer labels win overlap rejection
  items.sort((a, b) => a.dist - b.dist);
  const placed = [];
  for (const it of items) {
    const isSelected = it.chunk.entry.id === selectedMapId;
    let collide = false;
    if (!isSelected) {
      for (const p of placed) {
        if (Math.abs(it.x - p.x) < 115 && Math.abs(it.y - p.y) < 22) {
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
      it.chunk.labelEl.style.opacity = it.dist > 650 ? '0.68' : '1.0';
      placed.push(it);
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

// Boot in Phase 1 Test Room mode
labelsLayer.style.display = 'none';
loadTestRoom();
animate();
