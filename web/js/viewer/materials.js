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
