// Real time 3D view of the car (docs/CONTRATO.md, section 9).
// Renders on demand: a frame is drawn only after the camera, a texture or the size changes.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from '../vendor/three/examples/jsm/environments/RoomEnvironment.js';
import { createCameraRig, isView } from './camera.js';
import {
  applyPaintMaps,
  carbonMaterial,
  createPaintMaterial,
  createSilhouetteMaterial,
  isCarbonName,
  neutralMaterial,
  texturedMaterial,
} from './materials.js';

const MODEL_PATH = /^[a-z0-9_-]+\/[a-z0-9_-]+\.glb$/;
const MAX_PIXEL_RATIO = 2;

/** Uses the canvas given by the UI; `container` may be that canvas or its parent element. */
function resolveCanvas(container) {
  if (container instanceof HTMLCanvasElement) return container;
  let canvas = container.querySelector('canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.append(canvas);
  }
  return canvas;
}

export function createViewer(container) {
  const canvas = resolveCanvas(container);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0); // the CSS of the pane is the background

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
  camera.position.set(5, 2.5, 5);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !reducedMotion.matches;
  controls.dampingFactor = 0.12;
  const rig = createCameraRig(camera, controls);

  const paintMaterial = createPaintMaterial();
  const silhouetteMaterial = createSilhouetteMaterial();
  const neutrals = new Map();
  const textured = new Map();
  const carbons = new Map();
  const loader = new GLTFLoader();
  const textureManager = new THREE.LoadingManager();
  textureManager.onLoad = () => requestRender(); // draw once the fixed textures arrive
  const textureLoader = new THREE.TextureLoader(textureManager);
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const hits = [];
  const spherical = new THREE.Spherical();
  const sphericalOffset = new THREE.Vector3();

  // One entry per texture kind; `texture` wraps the canvas owned by the editor.
  const sources = {
    paint: { canvas: null, texture: null, width: 0, height: 0, dirty: false },
    spec: { canvas: null, texture: null, width: 0, height: 0, dirty: false },
  };

  let environment = null;
  let car = null; // { root, box, paintables, paintSize }
  let view = '3q';
  let framed = true; // false once the user moves the camera by hand
  let loadToken = 0;
  let frameId = 0;
  let frames = 0;
  let disposed = false;

  function buildEnvironment() {
    environment?.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = pmrem.fromScene(room, 0.04);
    scene.environment = environment.texture;
    room.dispose();
    pmrem.dispose();
  }

  function draw() {
    if (disposed || canvas.clientWidth === 0 || canvas.clientHeight === 0) return;
    renderer.render(scene, camera);
    frames += 1;
  }

  function frame(now) {
    frameId = 0;
    for (const source of Object.values(sources)) {
      if (source.dirty && source.texture) source.texture.needsUpdate = true;
      source.dirty = false;
    }
    if (rig.moving) {
      rig.step(now);
      if (rig.moving) requestRender();
    } else {
      // With damping, update() emits 'change' (and so another frame) until the camera settles.
      controls.update();
    }
    draw();
  }

  function requestRender() {
    if (!frameId && !disposed) frameId = requestAnimationFrame(frame);
  }

  function setSource(kind, nextCanvas) {
    const source = sources[kind];
    source.texture?.dispose();
    source.canvas = nextCanvas || null;
    source.texture = null;
    source.dirty = false;
    source.width = 0;
    source.height = 0;
    if (nextCanvas) {
      const texture = new THREE.CanvasTexture(nextCanvas);
      texture.flipY = false; // glTF UV origin is the top left corner, as in the template
      texture.colorSpace = kind === 'paint' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      source.texture = texture;
      source.width = nextCanvas.width;
      source.height = nextCanvas.height;
    }
    applyPaintMaps(paintMaterial, sources.paint.texture, sources.spec.texture);
    requestRender();
  }

  function frameView(animate) {
    if (!car) return;
    framed = true;
    rig.go(view, car.box, animate && !reducedMotion.matches);
    requestRender();
  }

  function removeCar() {
    if (!car) return;
    scene.remove(car.root);
    car.root.traverse((object) => object.geometry?.dispose());
    car = null;
    hits.length = 0;
  }

  /** Replaces the loader materials with ours and returns the meshes that can be painted. */
  function dressCar(root, baseUrl) {
    const paintables = [];
    const discarded = new Set();
    root.traverse((object) => {
      if (!object.isMesh) return;
      const original = object.material;
      const extras = original.userData;
      discarded.add(original);
      if (extras.silhouette || object.userData.silhouette) {
        object.material = silhouetteMaterial;
      } else if (extras.paintable) {
        object.material = paintMaterial;
        paintables.push(object);
      } else {
        let material = null;
        if (extras.textureFiles && typeof extras.textureFiles === 'object') {
          material = texturedMaterial(original.name, extras.textureFiles, baseUrl, textureLoader, textured);
        }
        if (!material && isCarbonName(original.name)) material = carbonMaterial(original.name, carbons);
        if (!material) material = neutralMaterial(original.name, neutrals);
        object.material = material;
      }
    });
    for (const material of discarded) material.dispose();
    return paintables;
  }

  async function loadCar(entry) {
    if (!MODEL_PATH.test(entry?.model)) throw new Error('Ruta de modelo no válida.');
    const token = ++loadToken;
    const info = { partial: !!entry.partial, coverage: Number(entry.coverage) || 0 };
    let gltf;
    try {
      gltf = await loader.loadAsync(`/models/${entry.model}`);
    } catch (cause) {
      throw new Error('No se pudo cargar el modelo 3D del coche.', { cause });
    }
    const modelUrl = new URL(`/models/${entry.model}`, location.href);
    const baseUrl = new URL('./', modelUrl);
    const paintables = dressCar(gltf.scene, baseUrl);
    if (token !== loadToken || disposed) {
      // A newer load (or dispose) won the race: drop this one.
      gltf.scene.traverse((object) => object.geometry?.dispose());
      return info;
    }
    removeCar();
    gltf.scene.updateMatrixWorld(true);
    car = {
      root: gltf.scene,
      box: new THREE.Box3().setFromObject(gltf.scene),
      paintables,
      paintSize: Number(entry.paintSize) || 2048,
    };
    scene.add(car.root);
    frameView(false);
    return info;
  }

  function setView(name) {
    if (!isView(name)) return;
    view = name;
    frameView(true);
  }

  function markDirty(kind) {
    const source = sources[kind];
    if (!source?.texture) return;
    // A resized canvas needs a new GPU texture, not just a new upload.
    if (source.canvas.width !== source.width || source.canvas.height !== source.height) {
      setSource(kind, source.canvas);
      return;
    }
    source.dirty = true;
    requestRender();
  }

  function pickUV(clientX, clientY) {
    if (!car) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((clientY - rect.top) / rect.height) * 2,
    );
    if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return null;
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    hits.length = 0;
    raycaster.intersectObjects(car.paintables, false, hits);
    const uv = hits[0]?.uv;
    hits.length = 0;
    if (!uv) return null;
    const u = THREE.MathUtils.clamp(uv.x, 0, 1);
    const v = THREE.MathUtils.clamp(uv.y, 0, 1);
    const width = sources.paint.width || car.paintSize;
    const height = sources.paint.height || car.paintSize;
    return { u, v, x: u * width, y: v * height };
  }

  function getPaintUVs() {
    if (!car) return new Float32Array(0);
    let count = 0;
    for (const mesh of car.paintables) {
      const geometry = mesh.geometry;
      const uv = geometry.getAttribute('uv');
      if (!uv) continue;
      const index = geometry.getIndex();
      const total = index ? index.count : uv.count;
      count += total - (total % 3);
    }
    const uvs = new Float32Array(count * 2);
    let offset = 0;
    for (const mesh of car.paintables) {
      const geometry = mesh.geometry;
      const uv = geometry.getAttribute('uv');
      if (!uv) continue;
      const index = geometry.getIndex();
      const total = index ? index.count : uv.count;
      const end = total - (total % 3);
      for (let i = 0; i < end; i += 1) {
        const vertex = index ? index.getX(i) : i;
        uvs[offset] = uv.getX(vertex);
        uvs[offset + 1] = uv.getY(vertex);
        offset += 2;
      }
    }
    return uvs;
  }

  function getPaintParts() {
    if (!car) return [];
    return car.paintables.map((mesh) => mesh.name || mesh.parent?.name || '');
  }

  function applyOrbit() {
    sphericalOffset.setFromSpherical(spherical).add(controls.target);
    camera.position.copy(sphericalOffset);
    camera.lookAt(controls.target);
    framed = false;
    rig.cancel();
    controls.update();
    requestRender();
  }

  function orbitBy(dAzimuthDeg, dPolarDeg) {
    if (!Number.isFinite(dAzimuthDeg) || !Number.isFinite(dPolarDeg)) return;
    spherical.setFromVector3(sphericalOffset.copy(camera.position).sub(controls.target));
    spherical.theta += THREE.MathUtils.degToRad(dAzimuthDeg);
    spherical.phi = THREE.MathUtils.clamp(
      spherical.phi + THREE.MathUtils.degToRad(dPolarDeg),
      0.01,
      Math.PI - 0.01,
    );
    applyOrbit();
  }

  function zoomBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    spherical.setFromVector3(sphericalOffset.copy(camera.position).sub(controls.target));
    spherical.radius = THREE.MathUtils.clamp(
      spherical.radius / factor,
      controls.minDistance,
      controls.maxDistance,
    );
    applyOrbit();
  }

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (disposed || width === 0 || height === 0) return; // hidden pane
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (framed && car) rig.go(view, car.box, false);
    // Setting the size clears the buffer: draw now to avoid a blank frame.
    draw();
    requestRender();
  }

  function onControlsStart() {
    framed = false;
    rig.cancel();
  }

  function onContextRestored() {
    buildEnvironment(); // render targets are lost with the context
    requestRender();
  }

  function onMotionChange() {
    controls.enableDamping = !reducedMotion.matches;
  }

  function disposeMaterial(material) {
    const textures = material.userData?.textures;
    if (Array.isArray(textures)) {
      for (const texture of textures) texture.dispose();
      textures.length = 0;
    }
    material.dispose();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loadToken += 1;
    cancelAnimationFrame(frameId);
    observer.disconnect();
    reducedMotion.removeEventListener('change', onMotionChange);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    controls.dispose();
    removeCar();
    sources.paint.texture?.dispose();
    sources.spec.texture?.dispose();
    paintMaterial.dispose();
    silhouetteMaterial.dispose();
    for (const material of neutrals.values()) disposeMaterial(material);
    neutrals.clear();
    for (const material of textured.values()) disposeMaterial(material);
    textured.clear();
    for (const material of carbons.values()) disposeMaterial(material);
    carbons.clear();
    textureManager.onLoad = undefined;
    environment?.dispose();
    renderer.dispose();
  }

  controls.addEventListener('change', requestRender);
  controls.addEventListener('start', onControlsStart);
  reducedMotion.addEventListener('change', onMotionChange);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  const observer = new ResizeObserver(resize);
  buildEnvironment();
  observer.observe(canvas);
  resize();

  return {
    loadCar,
    setPaintSource: (source) => setSource('paint', source),
    setSpecSource: (source) => setSource('spec', source),
    markDirty,
    setView,
    pickUV,
    getPaintUVs,
    getPaintParts,
    orbitBy,
    zoomBy,
    setOrbitEnabled: (enabled) => {
      controls.enabled = !!enabled;
    },
    resize,
    dispose,

    // Not part of the contract: only for the check page web/dev/viewer.html.
    debug: {
      get frames() {
        return frames;
      },
      /** Client coordinates of the top centre of the first paintable mesh whose name starts with `prefix`. */
      partCenter(prefix) {
        const mesh = car?.paintables.find((m) => m.name.startsWith(prefix));
        if (!mesh) return null;
        const box = new THREE.Box3().setFromObject(mesh);
        const point = box.getCenter(new THREE.Vector3());
        point.y = box.max.y;
        point.project(camera);
        const rect = canvas.getBoundingClientRect();
        return {
          clientX: rect.left + ((point.x + 1) / 2) * rect.width,
          clientY: rect.top + ((1 - point.y) / 2) * rect.height,
        };
      },
    },
  };
}
