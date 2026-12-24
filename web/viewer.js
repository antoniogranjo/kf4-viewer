import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ---- Scene & Renderer ----
const canvas = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.localClippingEnabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.setClearColor(0x000000, 0); // let CSS radial studio gradient show through

const scene = new THREE.Scene();
const worldFog = new THREE.FogExp2('#0f141d', 0.00072);
scene.fog = worldFog;

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 5200);
camera.position.set(110, 95, 165);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 2600;

// Architectural studio lighting
const hemiLight = new THREE.HemisphereLight(0xe4eeff, 0x3b3838, 1.05);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.25);
keyLight.position.set(240, 420, 200);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x8bb2dc, 0.6);
fillLight.position.set(-280, 120, -240);
scene.add(fillLight);

// Reference helpers (10m grid + XYZ axes)
const helpersGroup = new THREE.Group();
const grid = new THREE.GridHelper(1200, 120, 0x3a4457, 0x1e2430);
helpersGroup.add(grid);
const axes = new THREE.AxesHelper(24);
helpersGroup.add(axes);
helpersGroup.visible = false;
scene.add(helpersGroup);

// Dual horizontal clipping planes (Y-slice)
const clipMinPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 210);
const clipMaxPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 230);
const activeClips = [clipMinPlane, clipMaxPlane];

// Containers
const singleGroup = new THREE.Group();
const worldGroup = new THREE.Group();
const liquidsGroup = new THREE.Group();
const linksGroup = new THREE.Group();
const routeLineGroup = new THREE.Group();
const poiMarkersGroup = new THREE.Group();
scene.add(singleGroup, worldGroup, liquidsGroup, linksGroup, routeLineGroup, poiMarkersGroup);
linksGroup.visible = false;

const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const ndcPointer = new THREE.Vector2();

// ---- URL Params & Hash Restore ----
const queryParams = new URLSearchParams(window.location.search);
function parseHashState() {
  const h = window.location.hash.replace(/^#/, '');
  if (!h) return null;
  const sp = new URLSearchParams(h);
  const out = {};
  if (sp.get('m')) out.mode = sp.get('m');
  if (sp.get('s')) out.shading = sp.get('s');
  if (sp.get('ds')) out.doubleSided = sp.get('ds') === '1';
  if (sp.get('sel')) out.sel = Number(sp.get('sel'));
  if (sp.get('p')) out.pos = sp.get('p').split(',').map(Number);
  if (sp.get('t')) out.tgt = sp.get('t').split(',').map(Number);
  if (sp.get('dark')) out.dark = sp.get('dark') === '1';
  return out;
}
const hashState = parseHashState();

// ---- State ----
let mode = hashState?.mode || (queryParams.get('mode') === 'single' ? 'single' : 'world');
const initialMapParam = hashState?.sel ?? (queryParams.get('map') ? Number(queryParams.get('map')) : null);

let shading = hashState?.shading || (mode === 'single' ? 'vertex' : 'zone');
// Default Full World to FrontSide architectural cutaway so dungeons open up like a diorama
let doubleSided = hashState?.doubleSided ?? (mode === 'single');
let showObjects = true;
let showLiquids = true;
let showLabels = true;
let showPois = true;
let showLinks = false;
let showFog = true;
let showDarkReality = hashState?.dark ?? false;
let showVariants = false;
let zenMode = false;

let selectedMapId = null;
let soloMapId = null;
let ghostFocusId = null;
let routeIds = null; // Array<number> when route finder active
let userInteracted = false;

let landmarks = null;
const byMapId = new Map();
const adjacency = new Map(); // id -> Array<{ id, isSeam, seamErrorMeters, isWarp }>
const loadedChunks = new Map(); // id -> { entry, root, archMeshes[], objMeshes[], labelEl, userHidden }
const allPickableMeshes = [];
const poiItems = []; // { poi, labelEl, markerMesh }
let singleMeshMeta = null;
let flyAnim = null;
let worldLoadedStarted = false;
let liquidsLoaded = false;
let singleLoaded = false;

// ---- Shared Ghost Material ----
const ghostMaterial = new THREE.MeshBasicMaterial({
  color: 0x7694b8,
  transparent: true,
  opacity: 0.1,
  depthWrite: false,
  side: THREE.FrontSide,
  clippingPlanes: activeClips,
});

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
const camElev = document.getElementById('cam-elev');
const compassRing = document.getElementById('compass-ring');
const labelsLayer = document.getElementById('labels-layer');
const zenHint = document.getElementById('zen-hint');
const activeBanner = document.getElementById('active-banner');
const activeBannerText = document.getElementById('active-banner-text');
const btnBannerClear = document.getElementById('btn-banner-clear');

const btnModeWorld = document.getElementById('btn-mode-world');
const btnModeSingle = document.getElementById('btn-mode-single');
const viewpointRow = document.getElementById('viewpoint-row');
const selViewpoint = document.getElementById('sel-viewpoint');
const selShading = document.getElementById('sel-shading');
const elevLegend = document.getElementById('elev-legend');

const btnSide = document.getElementById('btn-side');
const btnObjects = document.getElementById('btn-objects');
const btnLiquids = document.getElementById('btn-liquids');
const btnLabels = document.getElementById('btn-labels');
const btnPois = document.getElementById('btn-pois');
const btnLinks = document.getElementById('btn-links');
const btnFog = document.getElementById('btn-fog');
const btnGrid = document.getElementById('btn-grid');
const btnDark = document.getElementById('btn-dark');
const btnVariants = document.getElementById('btn-variants');
const btnReset = document.getElementById('btn-reset');
const btnCopyLink = document.getElementById('btn-copy-link');
const btnZen = document.getElementById('btn-zen');

const sliceMin = document.getElementById('slice-min');
const sliceMax = document.getElementById('slice-max');
const sliceReadout = document.getElementById('slice-readout');
const strataChips = Array.from(document.querySelectorAll('.strata-chip'));

const progressWrap = document.getElementById('progress-wrap');
const progressBar = document.getElementById('progress-bar');

const sidebar = document.getElementById('sidebar');
const btnSidebar = document.getElementById('btn-sidebar');
const tabMaps = document.getElementById('tab-maps');
const tabRoute = document.getElementById('tab-route');
const panelMaps = document.getElementById('panel-maps');
const panelRoute = document.getElementById('panel-route');
const searchMaps = document.getElementById('search-maps');
const mapList = document.getElementById('map-list');
const btnShowAll = document.getElementById('btn-show-all');
const btnHideAll = document.getElementById('btn-hide-all');
const btnClearSolo = document.getElementById('btn-clear-solo');

const routeFromSel = document.getElementById('route-from');
const routeToSel = document.getElementById('route-to');
const btnRouteFind = document.getElementById('btn-route-find');
const btnRouteSwap = document.getElementById('btn-route-swap');
const btnRouteClear = document.getElementById('btn-route-clear');
const routeSummary = document.getElementById('route-summary');
const routeSteps = document.getElementById('route-steps');

const inspector = document.getElementById('inspector');
const inspDot = document.getElementById('insp-dot');
const inspId = document.getElementById('insp-id');
const inspZone = document.getElementById('insp-zone');
const inspName = document.getElementById('insp-name');
const inspMeta = document.getElementById('insp-meta');
const inspNeighbors = document.getElementById('insp-neighbors');
const inspPoisWrap = document.getElementById('insp-pois-wrap');
const inspPois = document.getElementById('insp-pois');
const btnInspClose = document.getElementById('btn-insp-close');
const btnInspGhost = document.getElementById('btn-insp-ghost');
const btnInspSolo = document.getElementById('btn-insp-solo');
const btnInspFrom = document.getElementById('btn-insp-from');
const btnInspTo = document.getElementById('btn-insp-to');
const btnInspHide = document.getElementById('btn-insp-hide');

// ---- GPU Architectural Shader Factory ----
function createArchitecturalMaterial(modeName, zoneColorHex, isObjectMesh = false) {
  const side = doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  if (modeName === 'wire') {
    return new THREE.MeshBasicMaterial({
      color: new THREE.Color(isObjectMesh ? '#f2d39b' : zoneColorHex || '#7fa0c4'),
      wireframe: true,
      clippingPlanes: activeClips,
    });
  }

  let baseColor = new THREE.Color(0xffffff);
  let useVertColor = true;
  if (modeName === 'zone') {
    baseColor = new THREE.Color(zoneColorHex || '#98a8b8');
    if (isObjectMesh) baseColor.lerp(new THREE.Color('#fce6ba'), 0.48);
  } else if (modeName === 'clay') {
    baseColor = new THREE.Color(isObjectMesh ? '#e5be91' : '#d2d7e0');
  } else if (modeName === 'elevation') {
    baseColor = new THREE.Color(isObjectMesh ? '#fff0d8' : '#ffffff');
  }

  const mat = new THREE.MeshStandardMaterial({
    color: baseColor,
    vertexColors: useVertColor,
    roughness: modeName === 'clay' ? 0.9 : 0.86,
    metalness: 0.03,
    flatShading: true,
    side,
    clippingPlanes: activeClips,
  });

  mat.customProgramCacheKey = () => `kf4_${modeName}_v2`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vKf4WorldPos;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vKf4WorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vKf4WorldPos;
      vec3 kf4ElevRamp(float y) {
        float t = clamp((y + 190.0) / 400.0, 0.0, 1.0);
        vec3 c0 = vec3(0.17, 0.18, 0.46); // abyss
        vec3 c1 = vec3(0.12, 0.49, 0.66); // deep L1 / sea
        vec3 c2 = vec3(0.29, 0.72, 0.49); // mid L2
        vec3 c3 = vec3(0.91, 0.77, 0.33); // surface / L3
        vec3 c4 = vec3(0.91, 0.43, 0.24); // peaks / throne
        if (t < 0.25) return mix(c0, c1, t / 0.25);
        if (t < 0.50) return mix(c1, c2, (t - 0.25) / 0.25);
        if (t < 0.75) return mix(c2, c3, (t - 0.50) / 0.25);
        return mix(c3, c4, (t - 0.75) / 0.25);
      }`
    );

    const colorLogic =
      modeName === 'vertex'
        ? `
          // PS2 calibrated lift so dark interiors retain readability
          vec3 vc = vColor.rgb;
          diffuseColor.rgb = pow(clamp(vc * 1.48 + 0.045, 0.0, 1.0), vec3(0.76));
        `
        : modeName === 'elevation'
          ? `
            float lum = dot(vColor.rgb, vec3(0.299, 0.587, 0.114));
            float ao = mix(0.74, 1.12, clamp(sqrt(max(lum, 0.0) * 1.4), 0.0, 1.0));
            vec3 kf4N = normalize(cross(dFdx(vKf4WorldPos), dFdy(vKf4WorldPos)));
            if (!gl_FrontFacing) kf4N = -kf4N;
            float slope = kf4N.y > 0.35 ? mix(1.0, 1.16, smoothstep(0.35, 0.9, kf4N.y))
                        : (kf4N.y < -0.35 ? mix(0.94, 0.72, smoothstep(-0.35, -0.9, kf4N.y)) : 0.95);
            // Crisp subtle 10m topographic contour line
            float cDist = abs(fract(vKf4WorldPos.y * 0.1 + 0.5) - 0.5);
            float contour = smoothstep(0.0, 0.045, cDist);
            vec3 ramp = kf4ElevRamp(vKf4WorldPos.y) * diffuseColor.rgb;
            diffuseColor.rgb = ramp * ao * slope * mix(0.68, 1.0, contour);
          `
          : `
            // Zone Color & Clay: decouple from raw dark PS2 vertex lighting!
            float lum = dot(vColor.rgb, vec3(0.299, 0.587, 0.114));
            float ao = mix(0.72, 1.14, clamp(sqrt(max(lum, 0.0) * 1.38), 0.0, 1.0));
            vec3 kf4N = normalize(cross(dFdx(vKf4WorldPos), dFdy(vKf4WorldPos)));
            if (!gl_FrontFacing) kf4N = -kf4N;
            vec3 slopeTint = kf4N.y > 0.35
              ? mix(vec3(1.0), vec3(1.16, 1.15, 1.11), smoothstep(0.35, 0.9, kf4N.y))
              : (kf4N.y < -0.35
                ? mix(vec3(0.95), vec3(0.68, 0.74, 0.86), smoothstep(-0.35, -0.9, kf4N.y))
                : vec3(0.96, 0.96, 0.98));
            diffuseColor.rgb = diffuseColor.rgb * ao * slopeTint;
          `;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      colorLogic
    );
  };

  return mat;
}

function isChunkInFocus(mapId) {
  if (routeIds && routeIds.length > 0) return routeIds.includes(mapId);
  if (ghostFocusId !== null) return ghostFocusId === mapId;
  return true;
}

function applyChunkMaterials(chunk) {
  const inFocus = isChunkInFocus(chunk.entry.id);
  const archMat = inFocus
    ? createArchitecturalMaterial(shading, chunk.entry.zoneColor, false)
    : ghostMaterial;
  const objMat = inFocus
    ? createArchitecturalMaterial(shading, chunk.entry.zoneColor, true)
    : ghostMaterial;

  for (const m of chunk.archMeshes) {
    if (m.material && m.material !== ghostMaterial) m.material.dispose();
    m.material = archMat;
  }
  for (const m of chunk.objMeshes) {
    if (m.material && m.material !== ghostMaterial) m.material.dispose();
    m.material = objMat;
    m.visible = showObjects;
  }
}

function refreshAllMaterials() {
  if (singleMeshMeta) {
    const aMat = createArchitecturalMaterial(shading, '#c7b28a', false);
    const oMat = createArchitecturalMaterial(shading, '#c7b28a', true);
    for (const m of singleMeshMeta.archMeshes) {
      if (m.material && m.material !== ghostMaterial) m.material.dispose();
      m.material = aMat;
    }
    for (const m of singleMeshMeta.objMeshes) {
      if (m.material && m.material !== ghostMaterial) m.material.dispose();
      m.material = oMat;
      m.visible = showObjects;
    }
  }
  for (const chunk of loadedChunks.values()) {
    applyChunkMaterials(chunk);
  }
  elevLegend.classList.toggle('hidden', shading !== 'elevation');
  if (shading === 'vertex') {
    hemiLight.intensity = 1.25;
    keyLight.intensity = 1.05;
  } else {
    hemiLight.intensity = 1.05;
    keyLight.intensity = 1.25;
  }
  updateActiveBanner();
}

function updateActiveBanner() {
  if (routeIds && routeIds.length > 0) {
    const a = String(routeIds[0]).padStart(3, '0');
    const b = String(routeIds[routeIds.length - 1]).padStart(3, '0');
    activeBannerText.textContent = `Route: ${a} → ${b} (${routeIds.length - 1} hops)`;
    activeBanner.classList.remove('hidden');
  } else if (ghostFocusId !== null) {
    const e = byMapId.get(ghostFocusId);
    activeBannerText.textContent = `Ghost Focus: ${String(ghostFocusId).padStart(3, '0')} ${e?.name ?? ''}`;
    activeBanner.classList.remove('hidden');
  } else if (soloMapId !== null) {
    const e = byMapId.get(soloMapId);
    activeBannerText.textContent = `Solo: ${String(soloMapId).padStart(3, '0')} ${e?.name ?? ''}`;
    activeBanner.classList.remove('hidden');
  } else {
    activeBanner.classList.add('hidden');
  }
}

function splitArchAndObjectMeshes(root, mapId) {
  const archMeshes = [];
  const objMeshes = [];
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.userData.mapId = mapId;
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
      `${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)} m`;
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
    `${visibleCount}/${loadedChunks.size} maps · ` +
    `${verts.toLocaleString()} verts · ${tris.toLocaleString()} tris`;
}

// ---- Sync UI Controls Helper ----
function syncControlButtons() {
  btnSide.classList.toggle('active', !doubleSided);
  btnSide.textContent = doubleSided ? 'Double-Sided' : 'Cutaway';
  btnObjects.classList.toggle('active', showObjects);
  btnLiquids.classList.toggle('active', showLiquids);
  btnLabels.classList.toggle('active', showLabels);
  btnPois.classList.toggle('active', showPois);
  btnLinks.classList.toggle('active', showLinks);
  btnFog.classList.toggle('active', showFog);
  btnGrid.classList.toggle('active', helpersGroup.visible);
  btnDark.classList.toggle('active', showDarkReality);
  btnVariants.classList.toggle('active', showVariants);
  selShading.value = shading;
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
  const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.12;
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
      dur: 0.65,
    };
  }
}

function flyToPoint(pt, radius = 30) {
  const center = new THREE.Vector3(pt[0], pt[1], pt[2]);
  const dir = new THREE.Vector3(0.55, 0.48, 0.65).normalize();
  const targetPos = center.clone().addScaledVector(dir, radius * 1.65);
  flyAnim = {
    startPos: camera.position.clone(),
    endPos: targetPos,
    startTarget: controls.target.clone(),
    endTarget: center,
    t: 0,
    dur: 0.6,
  };
}

function computeCombinedBox(ids) {
  const box = new THREE.Box3();
  for (const id of ids) {
    const e = byMapId.get(id);
    if (!e || !e.bbox) continue;
    box.expandByPoint(new THREE.Vector3(...e.bbox.min));
    box.expandByPoint(new THREE.Vector3(...e.bbox.max));
  }
  return box;
}

function selectAndInspectMap(id, fly = true) {
  const entry = byMapId.get(id);
  if (!entry) return;
  selectedMapId = id;
  if (mode !== 'world') switchMode('world');

  // Ensure visible if hidden by user/filter
  const chunk = loadedChunks.get(id);
  if (chunk && !chunk.root.visible) {
    soloMapId = null;
    chunk.userHidden = false;
    if (entry.component === 1) showDarkReality = true;
    if (entry.variantOf !== null) showVariants = true;
    syncControlButtons();
    syncChunkVisibility();
  }

  buildLinksOverlay();
  renderInspector(id);
  renderSidebar();
  if (fly && entry.bbox) {
    frameBox(
      new THREE.Box3(new THREE.Vector3(...entry.bbox.min), new THREE.Vector3(...entry.bbox.max)),
      false
    );
  }
}

// ---- Area Inspector Card ----
function renderInspector(id) {
  const entry = byMapId.get(id);
  if (!entry) {
    inspector.classList.add('hidden');
    return;
  }
  inspDot.style.background = entry.zoneColor;
  inspId.textContent = String(entry.id).padStart(3, '0');
  inspZone.textContent = entry.zone;
  inspName.textContent = entry.name;

  const st = entry.stats;
  const minY = entry.bbox ? entry.bbox.min[1].toFixed(1) : '?';
  const maxY = entry.bbox ? entry.bbox.max[1].toFixed(1) : '?';
  inspMeta.innerHTML =
    `Elevation: <strong>${minY}m .. ${maxY}m</strong> · Depth: ${entry.depth} · Prima #${entry.primaNum}<br>` +
    (st
      ? `${st.vertices.toLocaleString()} verts · ${st.triangles.toLocaleString()} tris · ${st.objectsUsed ?? 0} objects`
      : '');

  btnInspGhost.classList.toggle('active', ghostFocusId === id);
  btnInspSolo.classList.toggle('active', soloMapId === id);
  const ch = loadedChunks.get(id);
  btnInspHide.textContent = ch && ch.userHidden ? 'Show' : 'Hide';

  // Connected Neighbors
  inspNeighbors.innerHTML = '';
  const nbrs = adjacency.get(id) || [];
  for (const nb of nbrs) {
    const ne = byMapId.get(nb.id);
    if (!ne) continue;
    const btn = document.createElement('button');
    btn.className = 'chip' + (nb.isSeam ? ' seam' : nb.isWarp ? ' warp' : '');
    const suffix = nb.isSeam ? ` (${nb.seamErrorMeters}m seam)` : nb.isWarp ? ' (warp)' : '';
    btn.textContent = `${String(nb.id).padStart(3, '0')} ${ne.name.replace(/^The /, '').slice(0, 18)}${suffix}`;
    btn.title = `${ne.name}${suffix}`;
    btn.addEventListener('click', () => selectAndInspectMap(nb.id, true));
    inspNeighbors.appendChild(btn);
  }
  if (!nbrs.length) {
    inspNeighbors.innerHTML = '<span style="color:var(--muted);font-size:11px">None</span>';
  }

  // POIs in this map
  const localPois = (landmarks?.pois || []).filter((p) => p.mapId === id);
  inspPoisWrap.classList.toggle('hidden', localPois.length === 0);
  inspPois.innerHTML = '';
  for (const poi of localPois) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    const icon = poi.type === 'boss' ? '◆' : poi.type === 'passage' ? '◈' : '✦';
    btn.textContent = `${icon} ${poi.name}`;
    btn.style.color =
      poi.type === 'boss' ? '#fecdd3' : poi.type === 'passage' ? '#ddd6fe' : '#fde68a';
    btn.addEventListener('click', () => flyToPoint(poi.position, poi.type === 'boss' ? 32 : 20));
    inspPois.appendChild(btn);
  }

  inspector.classList.remove('hidden');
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
      const { archMeshes, objMeshes } = splitArchAndObjectMeshes(root, 99);
      singleGroup.add(root);
      const box = new THREE.Box3().setFromObject(root);
      singleMeshMeta = { root, archMeshes, objMeshes, box };
      refreshAllMaterials();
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

// ---- Load Liquids Overlay (Water, Lava, Poison) ----
async function loadLiquidsOverlay() {
  if (liquidsLoaded) return;
  liquidsLoaded = true;
  try {
    const gltf = await loader.loadAsync('./liquids.glb');
    const root = gltf.scene;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const name = (obj.name || obj.parent?.name || '').toLowerCase();
      if (name === 'water') {
        obj.material = new THREE.MeshStandardMaterial({
          color: 0x2489cc,
          emissive: 0x0b3559,
          emissiveIntensity: 0.35,
          roughness: 0.2,
          metalness: 0.15,
          transparent: true,
          opacity: 0.62,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          clippingPlanes: activeClips,
        });
      } else if (name === 'lava') {
        obj.material = new THREE.MeshStandardMaterial({
          color: 0xff621f,
          emissive: 0xd93000,
          emissiveIntensity: 0.85,
          roughness: 0.45,
          transparent: true,
          opacity: 0.88,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          clippingPlanes: activeClips,
        });
      } else {
        obj.material = new THREE.MeshStandardMaterial({
          color: 0x4ade80,
          emissive: 0x15803d,
          emissiveIntensity: 0.5,
          roughness: 0.3,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          clippingPlanes: activeClips,
        });
      }
    });
    liquidsGroup.add(root);
    liquidsGroup.visible = mode === 'world' && showLiquids;
  } catch (err) {
    console.warn('No liquids.glb overlay found:', err);
  }
}

// ---- Load Landmarks, Graph Overlay, Route Dropdowns & POIs ----
async function ensureLandmarks() {
  if (landmarks) return landmarks;
  const resp = await fetch('./landmarks.json');
  landmarks = await resp.json();

  byMapId.clear();
  adjacency.clear();
  for (const m of landmarks.maps) {
    byMapId.set(m.id, m);
    adjacency.set(m.id, []);
  }
  for (const link of landmarks.links) {
    const a = byMapId.get(link.a);
    const b = byMapId.get(link.b);
    if (!a || !b) continue;
    adjacency.get(link.a).push({ id: link.b, isSeam: link.isSeam, seamErrorMeters: link.seamErrorMeters, isWarp: !!link.isWarp });
    adjacency.get(link.b).push({ id: link.a, isSeam: link.isSeam, seamErrorMeters: link.seamErrorMeters, isWarp: !!link.isWarp });
  }

  populateRouteSelects();
  buildLinksOverlay();
  buildPoisOverlay();
  renderSidebar();
  return landmarks;
}

function populateRouteSelects() {
  const sorted = [...landmarks.maps]
    .filter((m) => m.variantOf === null)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const html = sorted
    .map((m) => `<option value="${m.id}">${m.name} (${String(m.id).padStart(3, '0')})</option>`)
    .join('');
  routeFromSel.innerHTML = html;
  routeToSel.innerHTML = html;
  routeFromSel.value = '99';
  routeToSel.value = '38';
}

function buildLinksOverlay() {
  while (linksGroup.children.length) linksGroup.remove(linksGroup.children[0]);
  if (!landmarks) return;
  const dimPts = [];
  const hiPts = [];
  const seamPts = [];
  const warpPts = [];

  for (const link of landmarks.links) {
    const a = byMapId.get(link.a);
    const b = byMapId.get(link.b);
    if (!a || !b) continue;
    if (a.variantOf !== null || b.variantOf !== null) continue;
    const pa = a.anchor || a.playerStart;
    const pb = b.anchor || b.playerStart;
    const touchesSelected = selectedMapId !== null && (link.a === selectedMapId || link.b === selectedMapId);
    const target = link.isWarp
      ? warpPts
      : link.isSeam
        ? seamPts
        : touchesSelected
          ? hiPts
          : dimPts;
    target.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
  }

  const addLines = (pts, color, opacity) => {
    if (!pts.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    linksGroup.add(new THREE.LineSegments(g, m));
  };

  addLines(dimPts, 0x8fb8e6, selectedMapId !== null ? 0.22 : 0.62);
  addLines(hiPts, 0x22d3ee, 0.98);
  addLines(seamPts, 0xf59e0b, 0.95);
  addLines(warpPts, 0xf43f5e, 0.9);
}

function buildPoisOverlay() {
  while (poiMarkersGroup.children.length) poiMarkersGroup.remove(poiMarkersGroup.children[0]);
  for (const item of poiItems) item.labelEl.remove();
  poiItems.length = 0;

  if (!landmarks?.pois) return;
  const saveGeom = new THREE.OctahedronGeometry(1.9, 0);
  const passageGeom = new THREE.OctahedronGeometry(1.7, 0);
  const bossGeom = new THREE.OctahedronGeometry(3.2, 0);
  const saveMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  const passageMat = new THREE.MeshBasicMaterial({ color: 0xa78bfa });
  const bossMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

  for (const poi of landmarks.pois) {
    const geom = poi.type === 'boss' ? bossGeom : poi.type === 'passage' ? passageGeom : saveGeom;
    const mat = poi.type === 'boss' ? bossMat : poi.type === 'passage' ? passageMat : saveMat;
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(poi.position[0], poi.position[1], poi.position[2]);
    poiMarkersGroup.add(mesh);

    const el = document.createElement('div');
    el.className = `poi-label ${poi.type}`;
    el.innerHTML = `<span class="diamond"></span><span>${poi.name}</span>`;
    el.title = `${poi.name} (Map ${String(poi.mapId).padStart(3, '0')})`;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectAndInspectMap(poi.mapId, false);
      flyToPoint(poi.position, poi.type === 'boss' ? 34 : 22);
    });
    labelsLayer.appendChild(el);
    poiItems.push({ poi, labelEl: el, markerMesh: mesh });
  }
}

// ---- Route Finder (BFS Shortest Path) ----
function findShortestRoute(fromId, toId) {
  if (fromId === toId) return [fromId];
  const queue = [fromId];
  const prev = new Map([[fromId, null]]);
  while (queue.length > 0) {
    const u = queue.shift();
    for (const nb of adjacency.get(u) || []) {
      const e = byMapId.get(nb.id);
      if (!e || e.variantOf !== null) continue;
      if (prev.has(nb.id)) continue;
      prev.set(nb.id, u);
      if (nb.id === toId) {
        const path = [];
        let cur = toId;
        while (cur !== null) {
          path.push(cur);
          cur = prev.get(cur);
        }
        return path.reverse();
      }
      queue.push(nb.id);
    }
  }
  return null;
}

function runRouteFinder() {
  const fromId = Number(routeFromSel.value);
  const toId = Number(routeToSel.value);
  const path = findShortestRoute(fromId, toId);
  while (routeLineGroup.children.length) routeLineGroup.remove(routeLineGroup.children[0]);
  routeSteps.innerHTML = '';

  if (!path) {
    routeIds = null;
    routeSummary.textContent = 'No interconnected route found.';
    refreshAllMaterials();
    return;
  }

  routeIds = path;
  ghostFocusId = null;
  soloMapId = null;

  // Enable Dark Reality automatically if route enters it
  if (path.some((id) => byMapId.get(id)?.component === 1)) {
    showDarkReality = true;
    btnDark.classList.add('active');
    syncChunkVisibility();
  }

  const pts = [];
  for (let i = 0; i < path.length; i++) {
    const e = byMapId.get(path[i]);
    const a = e.anchor || e.playerStart;
    pts.push(new THREE.Vector3(a[0], a[1], a[2]));

    const step = document.createElement('div');
    step.className = 'route-step';
    let dyStr = 'START';
    if (i > 0) {
      const prevA = byMapId.get(path[i - 1]).anchor || byMapId.get(path[i - 1]).playerStart;
      const dy = a[1] - prevA[1];
      dyStr = `${dy >= 0 ? '+' : ''}${dy.toFixed(0)}m`;
    }
    step.innerHTML =
      `<span class="hop">#${i + 1}</span>` +
      `<span style="font-family:monospace;color:var(--accent-bright)">${String(e.id).padStart(3, '0')}</span>` +
      `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${e.name}</span>` +
      `<span class="dy">${dyStr}</span>`;
    step.addEventListener('click', () => selectAndInspectMap(e.id, true));
    routeSteps.appendChild(step);
  }

  // Draw glowing cyan path tube
  if (pts.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.15);
    const tube = new THREE.TubeGeometry(curve, Math.max(24, pts.length * 10), 1.4, 6, false);
    const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.92, depthTest: false });
    const mesh = new THREE.Mesh(tube, mat);
    mesh.renderOrder = 999;
    routeLineGroup.add(mesh);
  }

  const firstY = pts[0].y;
  const lastY = pts[pts.length - 1].y;
  routeSummary.textContent = `${path.length - 1} hops · Net ΔY: ${lastY - firstY >= 0 ? '+' : ''}${(lastY - firstY).toFixed(1)}m`;

  refreshAllMaterials();
  const b = computeCombinedBox(path);
  if (!b.isEmpty()) frameBox(b, false);
}

function clearFocusAndRoute() {
  routeIds = null;
  ghostFocusId = null;
  soloMapId = null;
  while (routeLineGroup.children.length) routeLineGroup.remove(routeLineGroup.children[0]);
  routeSteps.innerHTML = '';
  routeSummary.textContent = 'Pick two areas to illuminate the shortest interconnected path in X-Ray ghost mode.';
  syncChunkVisibility();
  refreshAllMaterials();
  if (selectedMapId !== null) renderInspector(selectedMapId);
}

// ---- Load Full World ----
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
  loadLiquidsOverlay();

  // Apply hash camera immediately if provided
  if (hashState?.pos?.length === 3 && hashState?.tgt?.length === 3) {
    camera.position.set(...hashState.pos);
    controls.target.set(...hashState.tgt);
    controls.update();
    userInteracted = true;
  } else {
    const startBox = computeCombinedBox([initialMapParam ?? 99]);
    if (!startBox.isEmpty()) frameBox(startBox, true);
  }

  progressWrap.classList.remove('hidden');
  const queue = landmarks.maps; // Sorted in BFS extraction order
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
        const { archMeshes, objMeshes } = splitArchAndObjectMeshes(root, entry.id);

        const labelEl = document.createElement('div');
        labelEl.className = 'landmark-label';
        labelEl.innerHTML =
          `<span class="dot" style="background:${entry.zoneColor}"></span>` +
          `<span class="tag">${String(entry.id).padStart(3, '0')}</span>` +
          `<span>${entry.name}</span>`;
        labelEl.addEventListener('click', (e) => {
          e.stopPropagation();
          selectAndInspectMap(entry.id, true);
        });
        labelsLayer.appendChild(labelEl);

        const vis = shouldEntryBeVisible(entry);
        root.visible = vis;
        worldGroup.add(root);
        const chunk = { entry, root, archMeshes, objMeshes, labelEl, userHidden: false };
        loadedChunks.set(entry.id, chunk);
        allPickableMeshes.push(...archMeshes, ...objMeshes);
        applyChunkMaterials(chunk);
      } catch (err) {
        console.warn(`Failed to load map ${entry.file}:`, err);
      } finally {
        done++;
        progressBar.style.width = `${(done / queue.length) * 100}%`;
        statusLine.textContent = `Streaming: ${done}/${queue.length} (${entry.name})`;
        updateStatsReadout();
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker));
  progressWrap.classList.add('hidden');
  const totals = landmarks.totals;
  statusLine.textContent = `${loadedChunks.size} maps · ${(totals.bytes / 1024 / 1024).toFixed(1)} MB · ${totals.savePoints} saves · ${totals.bosses} bosses`;
  syncChunkVisibility();
  updateStatsReadout();

  if (initialMapParam !== null && loadedChunks.has(initialMapParam) && !hashState?.pos) {
    selectAndInspectMap(initialMapParam, true);
  } else if (!userInteracted && landmarks?.worldBounds) {
    frameBox(
      new THREE.Box3(
        new THREE.Vector3(...landmarks.worldBounds.min),
        new THREE.Vector3(...landmarks.worldBounds.max)
      ),
      false
    );
  }
}

function syncChunkVisibility() {
  for (const chunk of loadedChunks.values()) {
    if (soloMapId !== null) {
      chunk.root.visible = chunk.entry.id === soloMapId;
    } else {
      chunk.root.visible = shouldEntryBeVisible(chunk.entry) && !chunk.userHidden;
    }
  }
  btnClearSolo.classList.toggle('hidden', soloMapId === null);
  updateActiveBanner();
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
  const sortedZones = [...byZone.entries()].sort((a, b) =>
    a[0].localeCompare(b[0], undefined, { sensitivity: 'base', numeric: true })
  );
  for (const [zone, entries] of sortedZones) {
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    const zh = document.createElement('div');
    zh.className = 'zone-header';

    const zcb = document.createElement('input');
    zcb.type = 'checkbox';
    zcb.checked = entries.some((e) => {
      const ch = loadedChunks.get(e.id);
      return ch ? ch.root.visible : shouldEntryBeVisible(e);
    });
    zcb.title = `Toggle all maps in ${zone}`;
    zcb.addEventListener('click', (e) => {
      e.stopPropagation();
      soloMapId = null;
      for (const en of entries) {
        const ch = loadedChunks.get(en.id);
        if (ch) ch.userHidden = !zcb.checked;
        if (en.component === 1 && zcb.checked) showDarkReality = true;
      }
      syncControlButtons();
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
          if (entry.component === 1 && cb.checked) showDarkReality = true;
          if (entry.variantOf !== null && cb.checked) showVariants = true;
          syncControlButtons();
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
      mname.title = `${entry.name} · Order #${entry.order} · Depth ${entry.depth}`;

      const solo = document.createElement('button');
      solo.className = 'solo-btn' + (soloMapId === entry.id ? ' active' : '');
      solo.textContent = '◎';
      solo.title = soloMapId === entry.id ? 'Exit Solo' : 'Solo this map';
      solo.addEventListener('click', (e) => {
        e.stopPropagation();
        soloMapId = soloMapId === entry.id ? null : entry.id;
        syncChunkVisibility();
        updateStatsReadout();
        if (soloMapId !== null) selectAndInspectMap(entry.id, true);
      });

      item.append(cb, ord, mid, mname, solo);
      item.addEventListener('click', () => selectAndInspectMap(entry.id, true));
      mapList.appendChild(item);
    }
  }
}

// ---- Mode Switch ----
async function switchMode(newMode) {
  mode = newMode;
  btnModeSingle.classList.toggle('active', mode === 'single');
  btnModeWorld.classList.toggle('active', mode === 'world');
  viewpointRow.classList.toggle('hidden', mode !== 'world');
  btnLiquids.classList.toggle('hidden', mode !== 'world');
  btnLabels.classList.toggle('hidden', mode !== 'world');
  btnPois.classList.toggle('hidden', mode !== 'world');

  if (mode === 'single') {
    singleGroup.visible = true;
    worldGroup.visible = false;
    liquidsGroup.visible = false;
    linksGroup.visible = false;
    routeLineGroup.visible = false;
    poiMarkersGroup.visible = false;
    labelsLayer.style.display = 'none';
    inspector.classList.add('hidden');
    sidebar.classList.add('collapsed');
    shading = 'vertex';
    doubleSided = true;
    scene.fog = null;
    syncControlButtons();
    loadTestRoom();
    refreshAllMaterials();
    updateStatsReadout();
  } else {
    singleGroup.visible = false;
    worldGroup.visible = true;
    liquidsGroup.visible = showLiquids;
    linksGroup.visible = showLinks;
    routeLineGroup.visible = true;
    poiMarkersGroup.visible = showPois;
    labelsLayer.style.display = showLabels || showPois ? 'block' : 'none';
    scene.fog = showFog ? worldFog : null;
    syncControlButtons();
    await loadWorldChunks();
    refreshAllMaterials();
  }
}

// ---- 3D Raycast Click-to-Inspect ----
let downPt = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 0) downPt = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !downPt || mode !== 'world') return;
  const dist = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  downPt = null;
  if (dist > 5) return; // was an orbit drag

  ndcPointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  ndcPointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndcPointer, camera);

  // Only pick visible, non-ghost meshes
  const candidates = allPickableMeshes.filter((m) => {
    const ch = loadedChunks.get(m.userData.mapId);
    return ch && ch.root.visible && m.visible && m.material !== ghostMaterial;
  });
  const hits = raycaster.intersectObjects(candidates, false);
  for (const h of hits) {
    // Respect active Y-slice planes
    if (h.point.y < -clipMinPlane.constant - 0.1 || h.point.y > clipMaxPlane.constant + 0.1) continue;
    const hitId = h.object.userData.mapId;
    if (hitId !== undefined) {
      selectAndInspectMap(hitId, false);
      return;
    }
  }
});

// ---- Track manual interaction so auto-frame doesn't interrupt user ----
controls.addEventListener('start', () => {
  userInteracted = true;
  flyAnim = null;
});

// ---- Controls Wiring ----
btnModeSingle.addEventListener('click', () => switchMode('single'));
btnModeWorld.addEventListener('click', () => switchMode('world'));
btnBannerClear.addEventListener('click', clearFocusAndRoute);

selViewpoint.addEventListener('change', () => {
  const vp = VIEWPOINTS[selViewpoint.value];
  if (!vp) return;
  if (mode !== 'world') switchMode('world');
  if (vp.enableDark && !showDarkReality) {
    showDarkReality = true;
    syncControlButtons();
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
  syncControlButtons();
  refreshAllMaterials();
});

btnObjects.addEventListener('click', () => {
  showObjects = !showObjects;
  syncControlButtons();
  if (singleMeshMeta) for (const m of singleMeshMeta.objMeshes) m.visible = showObjects;
  for (const chunk of loadedChunks.values()) for (const m of chunk.objMeshes) m.visible = showObjects;
  updateStatsReadout();
});

btnLiquids.addEventListener('click', () => {
  showLiquids = !showLiquids;
  syncControlButtons();
  liquidsGroup.visible = mode === 'world' && showLiquids;
});

btnLabels.addEventListener('click', () => {
  showLabels = !showLabels;
  syncControlButtons();
  labelsLayer.style.display = mode === 'world' && (showLabels || showPois) ? 'block' : 'none';
});

btnPois.addEventListener('click', () => {
  showPois = !showPois;
  syncControlButtons();
  poiMarkersGroup.visible = mode === 'world' && showPois;
  labelsLayer.style.display = mode === 'world' && (showLabels || showPois) ? 'block' : 'none';
});

btnLinks.addEventListener('click', () => {
  showLinks = !showLinks;
  syncControlButtons();
  linksGroup.visible = mode === 'world' && showLinks;
});

btnFog.addEventListener('click', () => {
  showFog = !showFog;
  syncControlButtons();
  scene.fog = mode === 'world' && showFog ? worldFog : null;
});

btnGrid.addEventListener('click', () => {
  helpersGroup.visible = !helpersGroup.visible;
  syncControlButtons();
});

btnDark.addEventListener('click', () => {
  showDarkReality = !showDarkReality;
  syncControlButtons();
  syncChunkVisibility();
  updateStatsReadout();
});

btnVariants.addEventListener('click', () => {
  showVariants = !showVariants;
  syncControlButtons();
  syncChunkVisibility();
  updateStatsReadout();
});

// Sidebar tabs
tabMaps.addEventListener('click', () => {
  tabMaps.classList.add('active');
  tabRoute.classList.remove('active');
  panelMaps.classList.remove('hidden');
  panelRoute.classList.add('hidden');
});
tabRoute.addEventListener('click', () => {
  tabRoute.classList.add('active');
  tabMaps.classList.remove('active');
  panelRoute.classList.remove('hidden');
  panelMaps.classList.add('hidden');
});

btnSidebar.addEventListener('click', () => sidebar.classList.toggle('collapsed'));
searchMaps.addEventListener('input', renderSidebar);

btnShowAll.addEventListener('click', () => {
  soloMapId = null;
  for (const ch of loadedChunks.values()) ch.userHidden = false;
  syncChunkVisibility();
  updateStatsReadout();
});
btnHideAll.addEventListener('click', () => {
  soloMapId = null;
  for (const ch of loadedChunks.values()) ch.userHidden = true;
  syncChunkVisibility();
  updateStatsReadout();
});
btnClearSolo.addEventListener('click', () => {
  soloMapId = null;
  syncChunkVisibility();
  updateStatsReadout();
});

// Route Finder buttons
btnRouteFind.addEventListener('click', runRouteFinder);
btnRouteSwap.addEventListener('click', () => {
  const tmp = routeFromSel.value;
  routeFromSel.value = routeToSel.value;
  routeToSel.value = tmp;
});
btnRouteClear.addEventListener('click', clearFocusAndRoute);

// Inspector buttons
btnInspClose.addEventListener('click', () => {
  inspector.classList.add('hidden');
  selectedMapId = null;
  buildLinksOverlay();
  renderSidebar();
});
btnInspGhost.addEventListener('click', () => {
  if (selectedMapId === null) return;
  routeIds = null;
  while (routeLineGroup.children.length) routeLineGroup.remove(routeLineGroup.children[0]);
  ghostFocusId = ghostFocusId === selectedMapId ? null : selectedMapId;
  refreshAllMaterials();
  renderInspector(selectedMapId);
});
btnInspSolo.addEventListener('click', () => {
  if (selectedMapId === null) return;
  soloMapId = soloMapId === selectedMapId ? null : selectedMapId;
  syncChunkVisibility();
  updateStatsReadout();
  renderInspector(selectedMapId);
});
btnInspFrom.addEventListener('click', () => {
  if (selectedMapId === null) return;
  routeFromSel.value = String(selectedMapId);
  tabRoute.click();
  sidebar.classList.remove('collapsed');
});
btnInspTo.addEventListener('click', () => {
  if (selectedMapId === null) return;
  routeToSel.value = String(selectedMapId);
  tabRoute.click();
  sidebar.classList.remove('collapsed');
  runRouteFinder();
});
btnInspHide.addEventListener('click', () => {
  if (selectedMapId === null) return;
  const ch = loadedChunks.get(selectedMapId);
  if (!ch) return;
  ch.userHidden = !ch.userHidden;
  syncChunkVisibility();
  updateStatsReadout();
  renderInspector(selectedMapId);
});

// Y-Slice & Strata Presets
function applySliceValues(lo, hi) {
  if (lo > hi) [lo, hi] = [hi, lo];
  sliceMin.value = String(lo);
  sliceMax.value = String(hi);
  clipMinPlane.constant = -lo;
  clipMaxPlane.constant = hi;
  sliceReadout.textContent = lo <= -210 && hi >= 230 ? 'ALL' : `${lo}m .. ${hi}m`;
  for (const sc of strataChips) {
    sc.classList.toggle('active', Number(sc.dataset.lo) === lo && Number(sc.dataset.hi) === hi);
  }
}
sliceMin.addEventListener('input', () => applySliceValues(Number(sliceMin.value), Number(sliceMax.value)));
sliceMax.addEventListener('input', () => applySliceValues(Number(sliceMin.value), Number(sliceMax.value)));
for (const sc of strataChips) {
  sc.addEventListener('click', () => applySliceValues(Number(sc.dataset.lo), Number(sc.dataset.hi)));
}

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

// Shareable URL Copy
function buildShareHash() {
  const sp = new URLSearchParams();
  sp.set('m', mode);
  sp.set('s', shading);
  sp.set('ds', doubleSided ? '1' : '0');
  if (showDarkReality) sp.set('dark', '1');
  if (selectedMapId !== null) sp.set('sel', String(selectedMapId));
  sp.set('p', [camera.position.x, camera.position.y, camera.position.z].map((v) => v.toFixed(1)).join(','));
  sp.set('t', [controls.target.x, controls.target.y, controls.target.z].map((v) => v.toFixed(1)).join(','));
  return `#${sp.toString()}`;
}
btnCopyLink.addEventListener('click', async () => {
  const hash = buildShareHash();
  window.history.replaceState(null, '', hash);
  try {
    await navigator.clipboard.writeText(window.location.href);
    const orig = btnCopyLink.textContent;
    btnCopyLink.textContent = 'Copied!';
    setTimeout(() => (btnCopyLink.textContent = orig), 1200);
  } catch {
    btnCopyLink.textContent = 'URL Updated';
    setTimeout(() => (btnCopyLink.textContent = 'Copy Link'), 1200);
  }
});

// Zen / Screenshot Mode (H)
let zenTimer = null;
function toggleZen() {
  zenMode = !zenMode;
  document.body.classList.toggle('zen-mode', zenMode);
  clearTimeout(zenTimer);
  if (zenMode) {
    zenHint.classList.remove('hidden');
    zenTimer = setTimeout(() => zenHint.classList.add('hidden'), 2400);
  } else {
    zenHint.classList.add('hidden');
  }
}
btnZen.addEventListener('click', toggleZen);

// ---- Keyboard Controls (Distance-scaled WASD/QE + Shift + R + H + Tab) ----
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k === 'r') resetCamera();
  if (k === 'h') toggleZen();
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
  const camDist = camera.position.distanceTo(controls.target);
  const baseSpeed = THREE.MathUtils.clamp(camDist * 0.78, 12, 340);
  const speed = baseSpeed * (keys.has('shift') ? 2.8 : 1.0) * dt;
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
    userInteracted = true;
    flyAnim = null;
    camera.position.add(moveVec);
    controls.target.add(moveVec);
  }
}

// ---- Floating Labels & POIs Projection ----
const projVec = new THREE.Vector3();
function updateLabels() {
  if (mode !== 'world' || zenMode || (!showLabels && !showPois)) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const camPos = camera.position;
  const placed = [];

  for (const item of poiItems) {
    const ch = loadedChunks.get(item.poi.mapId);
    const mapVis = ch ? ch.root.visible : (item.poi.component === 0 || showDarkReality);
    const inFocus = isChunkInFocus(item.poi.mapId);
    if (!showPois || !mapVis || (!inFocus && (ghostFocusId !== null || routeIds !== null))) {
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
    // Hide save/passage text pills when very far out (3D diamonds remain visible)
    if (item.poi.type !== 'boss' && dist > (selectedMapId === item.poi.mapId ? 9999 : 340)) {
      item.labelEl.style.display = 'none';
      continue;
    }
    const x = (projVec.x * 0.5 + 0.5) * w;
    const y = (-projVec.y * 0.5 + 0.5) * h;
    let collide = false;
    if (item.poi.type !== 'boss') {
      for (const pl of placed) {
        if (Math.abs(x - pl.x) < 92 && Math.abs(y - pl.y) < 18) {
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

  if (!showLabels) {
    for (const chunk of loadedChunks.values()) chunk.labelEl.style.display = 'none';
    return;
  }

  const items = [];
  for (const chunk of loadedChunks.values()) {
    const inFocus = isChunkInFocus(chunk.entry.id);
    if (!chunk.root.visible || (!inFocus && (ghostFocusId !== null || routeIds !== null))) {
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
    const isSel = it.chunk.entry.id === selectedMapId;
    it.chunk.labelEl.classList.toggle('selected', isSel);
    let collide = false;
    if (!isSel) {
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
      it.chunk.labelEl.style.opacity = it.dist > 720 ? '0.68' : '1.0';
      placed.push({ x: it.x, y: it.y });
    }
  }
}

// ---- Compass & Elevation Readout ----
const lookDir = new THREE.Vector3();
function updateCompassAndElev() {
  camElev.textContent = `Y: ${camera.position.y >= 0 ? '+' : ''}${camera.position.y.toFixed(1)}m`;
  camera.getWorldDirection(lookDir);
  const yawDeg = THREE.MathUtils.radToDeg(Math.atan2(lookDir.x, -lookDir.z));
  compassRing.style.transform = `rotate(${yawDeg.toFixed(1)}deg)`;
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
  updateCompassAndElev();
}

// Boot!
switchMode(mode);
animate();
