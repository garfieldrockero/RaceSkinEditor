// Cálculos de mover, escalar y girar. Devuelven siempre el parche de `props` de updateLayer, calculado
// a partir de la capa tal como estaba al empezar el gesto (así no se acumulan redondeos).

import { rotateVec } from './hittest.js';

export const ROTATE_STEP = 15;
const MIN_SIDE = 1;
const MAX_TEXT_SIZE = 4096;

const round = (value) => Math.round(value * 100) / 100;

/** Desplaza la capa (dx, dy). null si el tipo no tiene posición. */
export function movePatch(layer, dx, dy) {
  const p = layer.props;
  switch (layer.type) {
    case 'rect':
    case 'text':
      return { x: round(p.x + dx), y: round(p.y + dy) };
    case 'image':
      return { x: round((p.x ?? 0) + dx), y: round((p.y ?? 0) + dy) };
    case 'ellipse':
      return { cx: round(p.cx + dx), cy: round(p.cy + dy) };
    case 'gradient':
      return { x0: round(p.x0 + dx), y0: round(p.y0 + dy), x1: round(p.x1 + dx), y1: round(p.y1 + dy) };
    default:
      return null;
  }
}

/**
 * Escala arrastrando la esquina (sx, sy) ∈ {-1, 1} hasta `point`; la esquina opuesta no se mueve.
 * `proportional` conserva la proporción. El texto se escala siempre en proporción (solo tiene tamaño).
 */
export function scalePatch(layer, box, sx, sy, point, proportional = false) {
  const half = rotateVec((-sx * box.w) / 2, (-sy * box.h) / 2, box.rotation);
  const anchor = { x: box.cx + half.x, y: box.cy + half.y };
  const local = rotateVec(point.x - anchor.x, point.y - anchor.y, -box.rotation);
  let w = Math.max(MIN_SIDE, sx * local.x);
  let h = Math.max(MIN_SIDE, sy * local.y);
  const centre = () => {
    const offset = rotateVec((sx * w) / 2, (sy * h) / 2, box.rotation);
    return { x: anchor.x + offset.x, y: anchor.y + offset.y };
  };

  if (proportional || layer.type === 'text') {
    if (box.w <= 0 || box.h <= 0) return null;
    // Proyección del puntero sobre la diagonal de la caja.
    let factor = (sx * local.x * box.w + sy * local.y * box.h) / (box.w * box.w + box.h * box.h);
    factor = Math.max(factor, MIN_SIDE / Math.min(box.w, box.h));
    if (layer.type === 'text') {
      const size = Math.min(MAX_TEXT_SIZE, Math.max(1, Math.round(layer.props.size * factor)));
      factor = size / layer.props.size;
      w = box.w * factor;
      h = box.h * factor;
      const c = centre();
      const offset = rotateVec(box.ox * factor, box.oy * factor, box.rotation);
      return { size, x: round(c.x - offset.x), y: round(c.y - offset.y) };
    }
    w = box.w * factor;
    h = box.h * factor;
  }

  const c = centre();
  switch (layer.type) {
    case 'rect':
    case 'image':
      return { x: round(c.x - w / 2), y: round(c.y - h / 2), w: round(w), h: round(h) };
    case 'ellipse':
      return { cx: round(c.x), cy: round(c.y), rx: round(w / 2), ry: round(h / 2) };
    default:
      return null;
  }
}

/** Grados en (-180, 180], el rango de los controles de giro. */
export function normalizeAngle(degrees) {
  const wrapped = ((degrees % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

const angleOf = (cx, cy, point) => (Math.atan2(point.y - cy, point.x - cx) * 180) / Math.PI;

/**
 * Gira alrededor del centro de la caja lo que haya girado el puntero entre `from` y `to`.
 * `snap` ajusta el ángulo resultante a múltiplos de 15°.
 */
export function rotatePatch(layer, box, from, to, snap = false) {
  let rotation = box.rotation + angleOf(box.cx, box.cy, to) - angleOf(box.cx, box.cy, from);
  if (snap) rotation = Math.round(rotation / ROTATE_STEP) * ROTATE_STEP;
  rotation = round(normalizeAngle(rotation));
  if (layer.type !== 'text') return { rotation };
  // El texto gira sobre su anclaje: se recoloca para que lo que gire sea el centro de la caja.
  const offset = rotateVec(box.ox, box.oy, rotation);
  return { rotation, x: round(box.cx - offset.x), y: round(box.cy - offset.y) };
}
