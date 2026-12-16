// Lo que no sale en 3D: rayado sobre la plantilla, nota del visor y aviso de la capa seleccionada.
import { rasterizeCoverage, layerVisibility3d } from '../editor/coverage.js';
import { token } from './dom.js';

// Prefijo del nombre de la malla (hasta «_lod») -> nombre de la pieza.
const PART_NAMES = new Map([
  ['nose', 'morro'],
  ['hood', 'capó'],
  ['enginecover', 'tapa del motor'],
  ['trunk', 'maletero'],
  ['rear', 'parte trasera'],
  ['rearwing', 'alerón'],
  ['diveplanes', 'aletas delanteras'],
]);

const LAYER_MESSAGES = {
  hidden: 'Esta capa no se ve en 3D. Si cae sobre una pieza del coche, saldrá en iRacing.',
  partial: 'Parte de esta capa no se ve en 3D.',
};

const HATCH_STEP = 8; // celdas de la máscara (32 px de plantilla)

function partNames(parts) {
  const names = new Set();
  for (const part of parts) {
    const name = PART_NAMES.get(part.toLowerCase().split('_lod')[0]);
    if (name) names.add(name);
  }
  return [...names];
}

function joined(list) {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} y ${list.at(-1)}`;
}

// Canvas del tamaño de la máscara: velo y rayas donde no hay 3D, transparente donde sí.
function hatchCanvas({ res, data }) {
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = token('--uncovered-wash');
  ctx.fillRect(0, 0, res, res);
  ctx.strokeStyle = token('--uncovered-hatch');
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -res; x < res; x += HATCH_STEP) {
    ctx.moveTo(x, res);
    ctx.lineTo(x + res, 0);
  }
  ctx.stroke();

  const covered = document.createElement('canvas');
  covered.width = res;
  covered.height = res;
  const pixels = new ImageData(res, res);
  for (let i = 0; i < data.length; i++) pixels.data[i * 4 + 3] = data[i] ? 255 : 0;
  covered.getContext('2d').putImageData(pixels, 0, 0);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.drawImage(covered, 0, 0);
  return canvas;
}

// createCoverageView({ note, toggle, warning, redraw() })
//   -> { load(viewer, entry) -> {fraction, ms} | null, clear(), overlay() -> canvas|null,
//        warn(layer|null, options) }
export function createCoverageView({ note, toggle, warning, redraw }) {
  let mask = null;
  let hatch = null;
  let shown = true;

  toggle.addEventListener('click', () => {
    shown = !shown;
    toggle.setAttribute('aria-pressed', String(shown));
    redraw();
  });

  // Sin redibujar: al construir, la vista 2D todavía no existe.
  function reset() {
    mask = null;
    hatch = null;
    note.hidden = true;
    note.textContent = '';
    warning.textContent = '';
    toggle.disabled = true;
  }

  function clear() {
    reset();
    redraw();
  }

  function load(viewer, entry) {
    clear();
    const triangles = viewer.getPaintUVs();
    if (!triangles.length) return null;
    const start = performance.now();
    mask = rasterizeCoverage(triangles);
    const ms = performance.now() - start;
    hatch = hatchCanvas(mask);
    toggle.disabled = false;
    let covered = 0;
    for (const cell of mask.data) covered += cell;
    const parts = partNames(viewer.getPaintParts());
    if (entry.partial && parts.length) {
      note.textContent = `Vista parcial: en 3D solo salen ${joined(parts)}. El resto se pinta en la plantilla.`;
      note.hidden = false;
    }
    redraw();
    return { fraction: covered / mask.data.length, ms };
  }

  function warn(layer, options) {
    const state = layer && layer.visible ? layerVisibility3d(layer, mask, options) : null;
    const message = LAYER_MESSAGES[state] ?? '';
    // Solo si cambia: es una región role="status" y no debe repetirse en cada arrastre.
    if (warning.textContent !== message) warning.textContent = message;
  }

  reset();
  return { load, clear, overlay: () => (shown ? hatch : null), warn };
}
