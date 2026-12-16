// Qué parte de la plantilla se ve en el 3D. La máscara sale de las UV de las mallas pintables: las piezas
// que no están en el modelo no tienen triángulos y sus zonas quedan a 0.
//
// Máscara: { res, data }: data[fila * res + columna] = 1 si esa celda se ve. Fila 0 arriba, como la
// plantilla (las UV llegan en convención glTF, sin voltear).

import { layerBox, rotateVec } from './hittest.js';

const SAMPLES = 16;
const HIDDEN_BELOW = 0.1;
const PARTIAL_BELOW = 0.6;
const BOXED_TYPES = new Set(['rect', 'ellipse', 'text', 'image']);

/**
 * @param {Float32Array} triangles 6 números por triángulo (u,v por vértice), en 0..1
 * @param {number} [res] lado de la máscara
 * @returns {{res: number, data: Uint8Array}}
 */
export function rasterizeCoverage(triangles, res = 512) {
  if (!Number.isInteger(res) || res < 1 || res > 4096) throw new TypeError('Resolución de máscara no válida.');
  if (triangles.length % 6 !== 0) throw new TypeError('Cada triángulo necesita 6 números.');
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.beginPath();
  for (let i = 0; i < triangles.length; i += 6) {
    const ax = triangles[i] * res;
    const ay = triangles[i + 1] * res;
    let bx = triangles[i + 2] * res;
    let by = triangles[i + 3] * res;
    let cx = triangles[i + 4] * res;
    let cy = triangles[i + 5] * res;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!Number.isFinite(area)) continue;
    // Todos con el mismo sentido: si no, con «nonzero» las islas reflejadas que se solapan se anulan.
    if (area < 0) {
      [bx, cx] = [cx, bx];
      [by, cy] = [cy, by];
    }
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(cx, cy);
    ctx.closePath();
  }
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1; // tapa las costuras del suavizado entre triángulos vecinos
  ctx.lineJoin = 'bevel'; // sin picos en los triángulos muy afilados
  ctx.fill();
  ctx.stroke();
  const pixels = ctx.getImageData(0, 0, res, res).data;
  const data = new Uint8Array(res * res);
  for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4 + 3] >= 128 ? 1 : 0;
  return { res, data };
}

/**
 * Fracción (0..1) de la forma que cae en zona visible, muestreando 16 x 16 puntos.
 * @param {{res: number, data: Uint8Array}} mask
 * @param {number} size lado de la plantilla
 * @param {object} box caja de layerBox
 * @param {'rect'|'ellipse'} shape
 */
export function boxCoverage(mask, size, box, shape) {
  if (!(box.w > 0 && box.h > 0)) return 0;
  let total = 0;
  let covered = 0;
  for (let j = 0; j < SAMPLES; j++) {
    for (let i = 0; i < SAMPLES; i++) {
      const fx = ((i + 0.5) / SAMPLES) * 2 - 1;
      const fy = ((j + 0.5) / SAMPLES) * 2 - 1;
      if (shape === 'ellipse' && fx * fx + fy * fy > 1) continue;
      total++;
      const offset = rotateVec((fx * box.w) / 2, (fy * box.h) / 2, box.rotation);
      const col = Math.floor(((box.cx + offset.x) / size) * mask.res);
      const row = Math.floor(((box.cy + offset.y) / size) * mask.res);
      if (col < 0 || row < 0 || col >= mask.res || row >= mask.res) continue;
      covered += mask.data[row * mask.res + col];
    }
  }
  return covered / total;
}

/**
 * @returns {'visible'|'partial'|'hidden'|null} null: sin máscara, capa sin caja o sin tamaño.
 */
export function layerVisibility3d(layer, mask, { size, mirrorC, measureText, assets }) {
  if (!mask || !BOXED_TYPES.has(layer.type)) return null;
  const box = layerBox(layer, { measureText, assets });
  if (!box || !(box.w > 0 && box.h > 0)) return null;
  const shape = layer.type === 'ellipse' ? 'ellipse' : 'rect';
  const copies = [box];
  if (layer.mirror && Number.isFinite(mirrorC)) {
    copies.push({ ...box, cy: 2 * mirrorC - box.cy, rotation: -box.rotation });
  }
  const coverage = copies.map((copy) => boxCoverage(mask, size, copy, shape));
  if (coverage.every((c) => c < HIDDEN_BELOW)) return 'hidden';
  return coverage.some((c) => c < PARTIAL_BELOW) ? 'partial' : 'visible';
}
