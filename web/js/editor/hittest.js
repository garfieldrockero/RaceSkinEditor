// Geometría de las capas sobre la plantilla: caja orientada, contención y capa bajo un punto.
//
// Caja: { cx, cy, w, h, rotation, ox, oy }. (cx, cy) es el centro en píxeles de plantilla y `rotation`
// va en grados (sentido horario). (ox, oy) es el centro respecto al punto de anclaje de un texto, sin
// girar; en los demás tipos vale 0.
//
// Solo tienen caja los tipos con forma propia: rect, ellipse, text e image. Los que cubren toda la
// plantilla (fill, pattern, stripes, gradient, raster) no se seleccionan haciendo clic.

import { FONT_CSS, normalizeTextSticker } from './layers.js';
import { stickerBounds } from './sticker.js';

const DEG = Math.PI / 180;

/** Gira el vector (x, y) `degrees` grados en el sentido horario de la pantalla. */
export function rotateVec(x, y, degrees) {
  const cos = Math.cos(degrees * DEG);
  const sin = Math.sin(degrees * DEG);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/**
 * Medidor de texto con las mismas opciones que usa el compositor.
 * Devuelve (props) => { left, right, ascent, descent }: distancias desde el anclaje a la tinta.
 */
export function createTextMeasurer() {
  const ctx = document.createElement('canvas').getContext('2d');
  return (props) => {
    ctx.font = `${props.weight} ${props.size}px ${FONT_CSS.get(props.font)}`;
    ctx.textAlign = props.align;
    ctx.textBaseline = 'middle';
    const m = ctx.measureText(props.text);
    return {
      left: m.actualBoundingBoxLeft,
      right: m.actualBoundingBoxRight,
      ascent: m.actualBoundingBoxAscent,
      descent: m.actualBoundingBoxDescent,
    };
  };
}

/**
 * @param {object} layer
 * @param {{ measureText: Function, assets?: Map }} context
 * @returns la caja de la capa, o null si su tipo no tiene forma propia.
 */
export function layerBox(layer, { measureText, assets }) {
  const p = layer.props;
  const box = (cx, cy, w, h, rotation, ox = 0, oy = 0) => ({ cx, cy, w, h, rotation, ox, oy });
  switch (layer.type) {
    case 'rect':
      return box(p.x + p.w / 2, p.y + p.h / 2, p.w, p.h, p.rotation);
    case 'ellipse':
      return box(p.cx, p.cy, p.rx * 2, p.ry * 2, p.rotation);
    case 'image': {
      const image = assets?.get(p.asset)?.image;
      const w = p.w ?? image?.width ?? 0;
      const h = p.h ?? image?.height ?? 0;
      return box((p.x ?? 0) + w / 2, (p.y ?? 0) + h / 2, w, h, p.rotation ?? 0);
    }
    case 'text': {
      const m = measureText(p);
      const b = stickerBounds(m, normalizeTextSticker(p));
      const ox = (b.minX + b.maxX) / 2;
      const oy = (b.minY + b.maxY) / 2;
      const offset = rotateVec(ox, oy, p.rotation);
      return box(p.x + offset.x, p.y + offset.y, b.maxX - b.minX, b.maxY - b.minY, p.rotation, ox, oy);
    }
    default:
      return null;
  }
}

/** ¿Está el punto (x, y) dentro de la forma de la capa? `box` es su layerBox. */
export function containsPoint(layer, box, x, y) {
  if (!box || box.w <= 0 || box.h <= 0) return false;
  const local = rotateVec(x - box.cx, y - box.cy, -box.rotation);
  const ax = Math.abs(local.x);
  const ay = Math.abs(local.y);
  const halfW = box.w / 2;
  const halfH = box.h / 2;
  if (ax > halfW || ay > halfH) return false;
  if (layer.type === 'ellipse') return (ax / halfW) ** 2 + (ay / halfH) ** 2 <= 1;
  if (layer.type === 'rect') {
    const radius = Math.min(layer.props.radius, halfW, halfH);
    const qx = ax - (halfW - radius);
    const qy = ay - (halfH - radius);
    if (qx > 0 && qy > 0) return qx * qx + qy * qy <= radius * radius;
  }
  return true;
}

/** La capa visible de más arriba que contiene el punto, o null. `layers` va de abajo arriba. */
export function hitTest(layers, x, y, context) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible || layer.opacity === 0) continue;
    if (containsPoint(layer, layerBox(layer, context), x, y)) return layer;
  }
  return null;
}
