// Materials of the car preview. The GLB only carries names and extras; every look is defined here.
import * as THREE from 'three';

// Order of preference of the neutral looks, matched against the source material name.
const NEUTRAL_LOOKS = [
  { key: 'carbon', test: /carbon/i, color: 0x17191c, roughness: 0.38, metalness: 0.25 },
  { key: 'mesh', test: /grill|net/i, color: 0x0c0d0e, roughness: 0.75, metalness: 0.2 },
  { key: 'dark', test: /(?:)/, color: 0x25282d, roughness: 0.65, metalness: 0.15 },
];

/**
 * Makes the standard shader read the iRacing spec map layout from a single texture:
 * R = metalness (Three.js reads B), G = roughness (same), B = clearcoat (Three.js reads R).
 * The swizzle is done on the GPU, so the editor canvas is uploaded as it is.
 */
function useSpecLayout(material) {
  material.onBeforeCompile = (shader) => {
    const metalness = THREE.ShaderChunk.metalnessmap_fragment
      .replace('texelMetalness.b', 'texelMetalness.r');
    const lights = THREE.ShaderChunk.lights_physical_fragment
      .replace('texture2D( clearcoatMap, vClearcoatMapUv ).x', 'texture2D( clearcoatMap, vClearcoatMapUv ).z');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', metalness)
      .replace('#include <lights_physical_fragment>', lights);
  };
  material.customProgramCacheKey = () => 'iracing-spec-layout';
}

export function createPaintMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    name: 'paint',
    side: THREE.DoubleSide,
    clearcoatRoughness: 0.08,
  });
  useSpecLayout(material);
  applyPaintMaps(material, null, null);
  return material;
}

/** Binds (or removes) the paint and spec textures. Without spec, a plain glossy paint is shown. */
export function applyPaintMaps(material, paint, spec) {
  material.map = paint;
  material.color.set(paint ? 0xffffff : 0xb8bcc2);
  material.metalnessMap = spec;
  material.roughnessMap = spec;
  material.clearcoatMap = spec;
  material.metalness = spec ? 1 : 0;
  material.roughness = spec ? 1 : 0.4;
  material.clearcoat = 1;
  material.needsUpdate = true;
}

export function createSilhouetteMaterial() {
  return new THREE.MeshStandardMaterial({
    name: 'silhouette',
    color: 0x7f93ad,
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
}

/** Returns the neutral material for a source name, sharing instances through `cache` (a Map). */
export function neutralMaterial(name, cache) {
  const look = NEUTRAL_LOOKS.find((l) => l.test.test(name));
  let material = cache.get(look.key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({
      name: look.key,
      color: look.color,
      roughness: look.roughness,
      metalness: look.metalness,
      side: THREE.DoubleSide,
    });
    cache.set(look.key, material);
  }
  return material;
}

// Keys of the auxiliary maps in `extras.textureFiles`; the base color map is any other `.mip` key.
const AUX_SUFFIX = /_(?:spec|nrm|normal|ao|ambocc|lm)\.mip$/i;
const NORMAL_SUFFIX = /_(?:nrm|normal)\.mip$/i;
const AO_SUFFIX = /_(?:ao|ambocc)\.mip$/i;

function isAllowedPath(path) {
  return (
    typeof path === 'string' &&
    path.startsWith('textures/') &&
    !path.includes('..') &&
    !path.includes('\\') &&
    path.endsWith('.png')
  );
}

function findPath(files, test) {
  for (const key of Object.keys(files)) {
    if (test(key)) return files[key];
  }
  return null;
}

function loadTexture(loader, baseUrl, path, colorSpace) {
  if (!isAllowedPath(path)) return null;
  const url = new URL(path, baseUrl);
  if (url.origin !== baseUrl.origin) return null;
  const texture = loader.load(url.href);
  texture.flipY = false; // glTF UV origin is the top left corner
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = colorSpace;
  return texture;
}

/**
 * Material of a non-paintable part using the decoded `.mip` textures of `files` (`extras.textureFiles`).
 * Returns null (so the caller can fall back to the neutral look) when there is no valid base color map.
 */
export function texturedMaterial(name, files, baseUrl, loader, cache) {
  const cached = cache.get(name);
  if (cached) return cached;
  if (!files || typeof files !== 'object') return null;

  const basePath = findPath(files, (key) => /\.mip$/i.test(key) && !AUX_SUFFIX.test(key));
  if (!isAllowedPath(basePath)) return null;

  const map = loadTexture(loader, baseUrl, basePath, THREE.SRGBColorSpace);
  if (!map) return null;
  const normalMap = loadTexture(loader, baseUrl, findPath(files, (key) => NORMAL_SUFFIX.test(key)), THREE.NoColorSpace);
  const aoMap = loadTexture(loader, baseUrl, findPath(files, (key) => AO_SUFFIX.test(key)), THREE.NoColorSpace);
  // `_spec.mip` is ignored for now: its channel layout is not confirmed for these fixed textures.

  const material = new THREE.MeshStandardMaterial({
    name,
    map,
    normalMap,
    aoMap,
    side: THREE.DoubleSide,
    roughness: 0.65,
    metalness: 0.1,
  });
  material.userData.textures = [map, normalMap, aoMap].filter(Boolean);
  cache.set(name, material);
  return material;
}

export function isCarbonName(name) {
  return typeof name === 'string' && name.startsWith('tiled_carbon');
}

/** 64x64 2x2 twill weave of very dark greys, drawn in a canvas (no external images). */
function createCarbonTexture() {
  const size = 64;
  const cell = 8;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.fillStyle = '#0a0b0d';
  context.fillRect(0, 0, size, size);
  for (let y = 0; y < size / cell; y += 1) {
    for (let x = 0; x < size / cell; x += 1) {
      const over = ((x + y) % 4) < 2;
      context.fillStyle = over ? '#1e2125' : '#0b0c0e';
      context.fillRect(x * cell, y * cell, cell, cell);
      // Subtle fiber line along the thread.
      context.fillStyle = over ? '#262a2f' : '#101214';
      if (over) context.fillRect(x * cell, y * cell + cell / 2 - 1, cell, 2);
      else context.fillRect(x * cell + cell / 2 - 1, y * cell, 2, cell);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 8);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Procedural carbon fiber material, shared through `cache` (a Map). */
export function carbonMaterial(name, cache) {
  const key = 'tiled_carbon';
  let material = cache.get(key);
  if (!material) {
    const map = createCarbonTexture();
    material = new THREE.MeshStandardMaterial({
      name: key,
      map,
      side: THREE.DoubleSide,
      roughness: 0.35,
      metalness: 0.25,
    });
    material.userData.textures = [map];
    cache.set(key, material);
  }
  return material;
}
