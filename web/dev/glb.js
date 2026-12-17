// Development check page: loads a GLB with the vendored GLTFLoader and optionally maps a template PNG on the
// paintable materials. Used by tools/ffcheck.py for phase 1 checks (wire fit). Not part of the editor.
import * as THREE from 'three';
import { GLTFLoader } from '../js/vendor/three/examples/jsm/loaders/GLTFLoader.js';

const SAFE = /^\.\.\/(models|templates)\/[a-z0-9_\-\/]+\.(glb|png)$/;
const params = new URLSearchParams(location.search);
const model = params.get('m') || '../models/test/model.glb';
const tex = params.get('tex');
const view = params.get('view') || '3q';
const info = document.getElementById('info');
const report = { done: false, ok: false };
window.__glb = report;

function finish(extra) {
  Object.assign(report, extra, { done: true });
  info.textContent = JSON.stringify(extra.error ? { error: extra.error } : { nodes: report.nodes.length });
}

if (!SAFE.test(model) || (tex && !SAFE.test(tex))) {
  finish({ error: 'ruta no permitida' });
} else {
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20242b);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(35, canvas.width / canvas.height, 0.05, 100);

  const loadTexture = tex
    ? new THREE.TextureLoader().loadAsync(tex).then((t) => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; return t; })
    : Promise.resolve(null);

  Promise.all([new GLTFLoader().loadAsync(model), loadTexture]).then(([gltf, map]) => {
    const nodes = [];
    const materials = new Map();
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      nodes.push(o.name);
      const m = o.material;
      const ex = m.userData || {};
      materials.set(m.name, { paintable: !!ex.paintable, silhouette: !!ex.silhouette });
      if (ex.silhouette) {
        o.material = new THREE.MeshStandardMaterial({ color: 0x8899aa, transparent: true, opacity: 0.25, depthWrite: false });
      } else if (ex.paintable && map) {
        o.material = new THREE.MeshStandardMaterial({ map, roughness: 0.5, side: THREE.DoubleSide });
      }
    });
    scene.add(gltf.scene);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const d = Math.max(size.x, size.y, size.z) * 1.6;
    const dirs = { side: [1, 0.15, 0], front: [0, 0.2, 1], back: [0, 0.2, -1], top: [0.001, 1, 0], '3q': [0.8, 0.45, 0.9] };
    const v = new THREE.Vector3(...(dirs[view] || dirs['3q'])).normalize().multiplyScalar(d);
    camera.position.copy(center).add(v);
    camera.lookAt(center);
    renderer.render(scene, camera);
    finish({ ok: true, nodes, materials: Object.fromEntries(materials), size: size.toArray(), center: center.toArray() });
  }).catch((e) => finish({ error: String(e && e.message || e) }));
}
