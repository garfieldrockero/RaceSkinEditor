// Real time 3D view of the car (docs/CONTRATO.md, section 9).
// Renders on demand: a frame is drawn only after the camera, a texture or the size changes.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from '../vendor/three/examples/jsm/loaders/OBJLoader.js';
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
const PAINT_MATERIAL_NAME = /carbodytexptr|car_?paint|livery|skin|paint|body|carroceria/i;
const MAX_MODEL_VERTICES = 2_000_000;
const MAX_MODEL_TRIANGLES = 1_000_000;
const MAX_OBJ_CHARS = 64 * 1024 * 1024;
const MAX_MATERIALS = 64;
const MAX_MATERIAL_NAME = 200;
const TARGET_MODEL_SIZE = 4.5;
const COVERAGE_RES = 256;
const TOO_BIG_MODEL = 'El modelo es demasiado grande (más de 2 millones de vértices).';
const TOO_MANY_MATERIALS = 'El modelo tiene más de 64 materiales y no se puede abrir.';
const MATERIAL_NAME_TOO_LONG = 'Un material del modelo tiene un nombre de más de 200 caracteres.';
const UNSUPPORTED_OBJECTS = 'El modelo trae elementos que no se pueden abrir (luces, cámaras, instancias, puntos o líneas).';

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

function disposeGeometries(root) {
  root?.traverse((object) => object.geometry?.dispose());
}

/** Disposes a scene that still has the loader's own materials (never the viewer's shared ones). */
function disposeLoadedScene(root) {
  if (!root) return;
  const materials = new Set();
  root.traverse((object) => {
    object.geometry?.dispose();
    const material = object.material;
    if (Array.isArray(material)) {
      for (const item of material) if (item) materials.add(item);
    } else if (material) {
      materials.add(material);
    }
  });
  for (const material of materials) {
    const textures = material.userData?.textures;
    if (Array.isArray(textures)) {
      for (const texture of textures) texture.dispose();
      textures.length = 0;
    }
    material.dispose();
  }
}

function parseGlb(loader, bytes) {
  let view = null;
  if (bytes instanceof Uint8Array) view = bytes;
  else if (bytes instanceof ArrayBuffer) view = new Uint8Array(bytes);
  else if (ArrayBuffer.isView(bytes)) view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!view) return Promise.reject(new Error('El modelo GLB no es válido.'));
  const buffer = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
  return new Promise((resolve, reject) => {
    loader.parse(buffer, '', (gltf) => resolve(gltf), (error) => reject(error));
  });
}

function flipUVs(root) {
  const seen = new Set();
  root.traverse((object) => {
    if (!object.isMesh) return;
    const uv = object.geometry?.getAttribute('uv');
    if (!uv || seen.has(uv)) return;
    seen.add(uv);
    for (let i = 0; i < uv.count; i += 1) uv.setY(i, 1 - uv.getY(i));
    uv.needsUpdate = true;
  });
}

function copyAttributes(source, target, vertices) {
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (!attribute) continue;
    const itemSize = attribute.itemSize;
    const values = new Float32Array(vertices.length * itemSize);
    for (let i = 0; i < vertices.length; i += 1) {
      const vertex = vertices[i];
      const offset = i * itemSize;
      values[offset] = attribute.getX(vertex);
      if (itemSize > 1) values[offset + 1] = attribute.getY(vertex);
      if (itemSize > 2) values[offset + 2] = attribute.getZ(vertex);
      if (itemSize > 3) values[offset + 3] = attribute.getW(vertex);
    }
    target.setAttribute(name, new THREE.BufferAttribute(values, itemSize));
  }
}

function sliceGeometry(source, start, count) {
  const sourceIndex = source.getIndex();
  let vertices;
  let indices = null;
  if (sourceIndex) {
    const total = sourceIndex.count;
    const from = Math.max(0, Math.min(total, start));
    const to = Math.max(from, Math.min(total, start + count));
    if (to <= from) return null;
    const remap = new Map();
    vertices = [];
    indices = new Uint32Array(to - from);
    for (let i = from; i < to; i += 1) {
      const vertex = sourceIndex.getX(i);
      let next = remap.get(vertex);
      if (next === undefined) {
        next = vertices.length;
        remap.set(vertex, next);
        vertices.push(vertex);
      }
      indices[i - from] = next;
    }
  } else {
    const position = source.getAttribute('position');
    const total = position ? position.count : 0;
    const from = Math.max(0, Math.min(total, start));
    const to = Math.max(from, Math.min(total, start + count));
    if (to <= from) return null;
    vertices = [];
    for (let i = from; i < to; i += 1) vertices.push(i);
  }
  const geometry = new THREE.BufferGeometry();
  copyAttributes(source, geometry, vertices);
  if (indices) geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

/** Replaces every multi-material mesh by one single-material mesh per geometry group. */
function splitByMaterial(root) {
  const targets = [];
  root.traverse((object) => {
    if (object.isMesh && Array.isArray(object.material)) targets.push(object);
  });
  for (const mesh of targets) {
    const materials = mesh.material;
    const geometry = mesh.geometry;
    const groups = Array.isArray(geometry?.groups) ? geometry.groups : [];
    if (!groups.length) {
      // No group to split by: keep the first material so no mesh keeps an array.
      const first = materials.find(Boolean);
      if (first) mesh.material = first;
      for (const material of materials) if (material && material !== first) material.dispose();
      continue;
    }
    const parent = mesh.parent;
    if (!parent) continue;
    const pieces = [];
    for (const group of groups) {
      const material = materials[group.materialIndex] ?? materials[0];
      if (!material || !(group.count > 0)) continue;
      const pieceGeometry = sliceGeometry(geometry, group.start, group.count);
      if (!pieceGeometry) continue;
      const piece = new THREE.Mesh(pieceGeometry, material);
      piece.name = mesh.name;
      piece.position.copy(mesh.position);
      piece.quaternion.copy(mesh.quaternion);
      piece.scale.copy(mesh.scale);
      if (!mesh.matrixAutoUpdate) {
        piece.matrixAutoUpdate = false;
        piece.matrix.copy(mesh.matrix);
      }
      piece.visible = mesh.visible;
      piece.frustumCulled = mesh.frustumCulled;
      piece.renderOrder = mesh.renderOrder;
      piece.userData = { ...mesh.userData };
      pieces.push(piece);
    }
    if (!pieces.length) {
      parent.remove(mesh);
      geometry?.dispose();
      continue;
    }
    for (const piece of pieces) parent.add(piece);
    parent.remove(mesh);
    geometry?.dispose();
  }
}

function checkModelLimits(root) {
  let vertices = 0;
  let triangles = 0;
  root.traverse((object) => {
    if (!object.isMesh) return;
    const geometry = object.geometry;
    const position = geometry?.getAttribute('position');
    const vertexCount = position ? position.count : 0;
    vertices += vertexCount;
    const index = geometry?.getIndex();
    triangles += Math.floor((index ? index.count : vertexCount) / 3);
  });
  if (vertices > MAX_MODEL_VERTICES || triangles > MAX_MODEL_TRIANGLES) {
    disposeGeometries(root);
    throw new Error(TOO_BIG_MODEL);
  }
}

/** Rejects scenes with objects the viewer does not support (lights, cameras, skins, instances, points, lines). */
function rejectUnsupportedObjects(root) {
  let unsupported = false;
  root.traverse((object) => {
    if (object.isLight || object.isCamera || object.isSkinnedMesh || object.isInstancedMesh
      || object.isPoints || object.isLine) {
      unsupported = true;
    }
  });
  if (!unsupported) return;
  disposeGeometries(root);
  throw new Error(UNSUPPORTED_OBJECTS);
}

/**
 * Fraction of the sheet covered by each material in one canvas pass: every material paints its triangles
 * in a colour from a 4×4×4 grid (up to 64 materials) and pixels are decoded back to their material index.
 * `entries`: [{ chunks: Float32Array[] }] with 6 numbers per triangle (u, v per vertex). Returns shares in order.
 */
function measureShares(entries, res) {
  const shares = new Array(entries.length).fill(0);
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return shares;
  const levels = [0, 85, 170, 255];
  let drawn = 0;
  for (const entry of entries) {
    if (!entry.chunks.length) continue;
    const r = levels[drawn & 3];
    const g = levels[(drawn >> 2) & 3];
    const b = levels[(drawn >> 4) & 3];
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1;
    ctx.lineJoin = 'bevel';
    ctx.beginPath();
    for (const chunk of entry.chunks) {
      for (let i = 0; i < chunk.length; i += 6) {
        const ax = chunk[i] * res;
        const ay = chunk[i + 1] * res;
        let bx = chunk[i + 2] * res;
        let by = chunk[i + 3] * res;
        let cx = chunk[i + 4] * res;
        let cy = chunk[i + 5] * res;
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (!Number.isFinite(area)) continue;
        if (area < 0) {
          [bx, cx] = [cx, bx];
          [by, cy] = [cy, by];
        }
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.lineTo(cx, cy);
        ctx.closePath();
      }
    }
    ctx.fill();
    ctx.stroke();
    drawn += 1;
  }
  if (drawn === 0) return shares;
  const pixels = ctx.getImageData(0, 0, res, res).data;
  const counts = new Uint32Array(drawn);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const index = Math.round(pixels[i] / 85)
      + (Math.round(pixels[i + 1] / 85) << 2)
      + (Math.round(pixels[i + 2] / 85) << 4);
    if (index < drawn) counts[index] += 1;
  }
  const total = res * res;
  let index = 0;
  for (let i = 0; i < entries.length; i += 1) {
    if (!entries[i].chunks.length) continue;
    shares[i] = counts[index] / total;
    index += 1;
  }
  return shares;
}

/** Scales imported models to a sensible size and rests them on y = 0, centred in X and Z. */
function normalizeImportedModel(root) {
  root.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const largest = Math.max(size.x, size.y, size.z);
  if (largest > 0 && (largest < 1 || largest > 20)) {
    root.scale.multiplyScalar(TARGET_MODEL_SIZE / largest);
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
  }
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.y -= box.min.y;
  root.position.z -= center.z;
  root.updateMatrixWorld(true);
}

function collectUvTriangles(geometry) {
  const uv = geometry?.getAttribute('uv');
  if (!uv) return new Float32Array(0);
  const index = geometry.getIndex();
  const total = index ? index.count : uv.count;
  const count = total - (total % 3);
  if (count <= 0) return new Float32Array(0);
  const values = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const vertex = index ? index.getX(i) : i;
    values[i * 2] = uv.getX(vertex);
    values[i * 2 + 1] = uv.getY(vertex);
  }
  return values;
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
  let car = null; // { root, box, paintables, paintSize, materials, meshes }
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

  /**
   * Replaces the loader materials with ours, chooses which ones are painted and measures the UV coverage
   * of every material name. `requestedPaint` (an array of names) overrides the automatic proposal.
   */
  function dressCar(root, baseUrl, requestedPaint) {
    const discarded = new Set();
    const records = [];
    const materialNames = new Map();
    const usedNames = new Set();
    const unnamedMaterials = new Set();
    const byName = new Map();
    const paintableNames = new Set();

    root.traverse((object) => {
      if (!object.isMesh) return;
      const material = object.material;
      if (!material || Array.isArray(material)) return;
      const raw = typeof material.name === 'string' ? material.name : '';
      if (raw.length > MAX_MATERIAL_NAME) throw new Error(MATERIAL_NAME_TOO_LONG);
      if (raw.trim() === '') {
        unnamedMaterials.add(material);
        return;
      }
      usedNames.add(raw);
    });
    if (usedNames.size + unnamedMaterials.size > MAX_MATERIALS) {
      throw new Error(TOO_MANY_MATERIALS);
    }

    let unnamed = 0;
    const nameOf = (material) => {
      if (materialNames.has(material)) return materialNames.get(material);
      let name = typeof material.name === 'string' ? material.name : '';
      if (name.trim() === '') {
        do {
          unnamed += 1;
          name = `Material ${unnamed}`;
        } while (usedNames.has(name));
        usedNames.add(name);
      }
      materialNames.set(material, name);
      return name;
    };

    root.traverse((object) => {
      if (!object.isMesh) return;
      const original = object.material;
      if (!original || Array.isArray(original)) return;
      const extras = original.userData || {};
      discarded.add(original);
      if (extras.silhouette || object.userData?.silhouette) {
        object.material = silhouetteMaterial;
        records.push({ mesh: object, name: null, silhouette: true, ownMaterial: silhouetteMaterial, painted: false });
        return;
      }
      const name = nameOf(original);
      let entry = byName.get(name);
      if (!entry) {
        entry = { name, triangles: 0, chunks: [] };
        byName.set(name, entry);
      }
      if (extras.paintable) paintableNames.add(name);
      const geometry = object.geometry;
      const position = geometry?.getAttribute('position');
      const index = geometry?.getIndex();
      const vertexCount = position ? position.count : (geometry?.getAttribute('uv')?.count ?? 0);
      entry.triangles += Math.floor((index ? index.count : vertexCount) / 3);
      const uvTriangles = collectUvTriangles(geometry);
      if (uvTriangles.length) entry.chunks.push(uvTriangles);
      records.push({ mesh: object, name, original, ownMaterial: null, painted: false });
    });

    const entries = [...byName.values()];
    const shares = measureShares(entries, COVERAGE_RES);
    const materials = entries.map((entry, index) => ({
      name: entry.name,
      share: shares[index],
      triangles: entry.triangles,
      paint: false,
    }));
    materials.sort((a, b) => b.share - a.share);

    const known = new Set(materials.map((item) => item.name));
    let painted;
    if (Array.isArray(requestedPaint)) {
      painted = new Set(requestedPaint.filter((name) => known.has(name)));
    } else {
      painted = new Set(materials.filter((item) => paintableNames.has(item.name)).map((item) => item.name));
      if (!painted.size) {
        painted = new Set(materials.filter((item) => PAINT_MATERIAL_NAME.test(item.name)).map((item) => item.name));
      }
      if (!painted.size && materials.length) painted.add(materials[0].name);
    }
    for (const item of materials) item.paint = painted.has(item.name);

    const paintables = [];
    for (const record of records) {
      if (record.silhouette) continue;
      const original = record.original;
      const extras = original.userData || {};
      let own = null;
      if (baseUrl && extras.textureFiles && typeof extras.textureFiles === 'object') {
        own = texturedMaterial(original.name, extras.textureFiles, baseUrl, textureLoader, textured);
      }
      if (!own && isCarbonName(original.name)) own = carbonMaterial(original.name, carbons);
      if (!own) own = neutralMaterial(original.name, neutrals);
      record.ownMaterial = own;
      if (painted.has(record.name)) {
        record.painted = true;
        record.mesh.material = paintMaterial;
        paintables.push(record.mesh);
      } else {
        record.mesh.material = own;
      }
    }
    for (const material of discarded) material.dispose();
    return { paintables, materials, meshes: records };
  }

  async function loadCar(entry, source = null, options = {}) {
    const token = ++loadToken;
    const info = { partial: !!entry?.partial, coverage: Number(entry?.coverage) || 0, materials: [] };
    const kind = source == null ? 'url' : source.kind;
    let root;
    let baseUrl = null;
    let imported = false;
    if (kind === 'url') {
      if (!MODEL_PATH.test(entry?.model)) throw new Error('Ruta de modelo no válida.');
      let gltf;
      try {
        gltf = await loader.loadAsync(`/models/${entry.model}`);
      } catch (cause) {
        throw new Error('No se pudo cargar el modelo 3D del coche.', { cause });
      }
      root = gltf.scene;
      const modelUrl = new URL(`/models/${entry.model}`, location.href);
      baseUrl = new URL('./', modelUrl);
    } else if (kind === 'glb') {
      let gltf;
      try {
        gltf = await parseGlb(loader, source.bytes);
      } catch (cause) {
        throw new Error('No se pudo cargar el modelo 3D del coche.', { cause });
      }
      root = gltf.scene;
      imported = true;
    } else if (kind === 'obj') {
      if (typeof source.text !== 'string') throw new Error('El modelo OBJ no es válido.');
      if (source.text.length > MAX_OBJ_CHARS) {
        throw new Error('El modelo OBJ ocupa más de 64 MB y no se puede abrir.');
      }
      try {
        root = new OBJLoader().parse(source.text);
      } catch (cause) {
        throw new Error('No se pudo cargar el modelo 3D del coche.', { cause });
      }
      imported = true;
    } else {
      throw new Error('Origen de modelo no válido.');
    }
    if (!root) throw new Error('No se pudo cargar el modelo 3D del coche.');
    if (token !== loadToken || disposed) {
      disposeLoadedScene(root);
      return info;
    }
    let dressed;
    try {
      rejectUnsupportedObjects(root);
      if (kind === 'obj') flipUVs(root);
      checkModelLimits(root);
      splitByMaterial(root);
      if (imported) normalizeImportedModel(root);
      dressed = dressCar(root, baseUrl, options?.paint);
    } catch (error) {
      disposeGeometries(root);
      throw error;
    }
    if (token !== loadToken || disposed) {
      disposeGeometries(root);
      return info;
    }
    removeCar();
    root.updateMatrixWorld(true);
    car = {
      root,
      box: new THREE.Box3().setFromObject(root),
      paintables: dressed.paintables,
      paintSize: Number(entry?.paintSize) || 2048,
      materials: dressed.materials,
      meshes: dressed.meshes,
    };
    scene.add(car.root);
    frameView(false);
    info.materials = dressed.materials;
    return info;
  }

  /** Changes which material names are painted without reloading the car. */
  function setPaintMaterials(names) {
    if (!car) return [];
    const known = new Set(car.materials.map((item) => item.name));
    const painted = new Set(Array.isArray(names) ? names.filter((name) => known.has(name)) : []);
    car.paintables = [];
    for (const record of car.meshes) {
      if (record.silhouette) continue;
      if (painted.has(record.name)) {
        record.painted = true;
        record.mesh.material = paintMaterial;
        car.paintables.push(record.mesh);
      } else {
        record.painted = false;
        record.mesh.material = record.ownMaterial;
      }
    }
    for (const item of car.materials) item.paint = painted.has(item.name);
    requestRender();
    return car.materials;
  }

  /** Copies of the UV and index buffers of every painted mesh, in glTF UV convention. */
  function getPaintPrimitives() {
    if (!car) return [];
    const primitives = [];
    for (const record of car.meshes) {
      if (record.silhouette || !record.painted) continue;
      const geometry = record.mesh.geometry;
      const uvAttribute = geometry?.getAttribute('uv');
      const uv = new Float32Array(uvAttribute ? uvAttribute.count * 2 : 0);
      if (uvAttribute) {
        for (let i = 0; i < uvAttribute.count; i += 1) {
          uv[i * 2] = uvAttribute.getX(i);
          uv[i * 2 + 1] = uvAttribute.getY(i);
        }
      }
      let index = null;
      const geometryIndex = geometry?.getIndex();
      if (uvAttribute && geometryIndex) {
        index = new Uint32Array(geometryIndex.count);
        for (let i = 0; i < geometryIndex.count; i += 1) index[i] = geometryIndex.getX(i);
      }
      primitives.push({
        shape: record.mesh.name || record.name || '',
        uv,
        index,
      });
    }
    return primitives;
  }

  /** Removes the model (empty-state 3D view). */
  function clearCar() {
    removeCar();
    requestRender();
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
    setPaintMaterials,
    getPaintPrimitives,
    clearCar,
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
