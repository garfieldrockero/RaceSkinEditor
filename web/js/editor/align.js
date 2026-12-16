// Centrar una capa en la plantilla.

import { movePatch } from './transform.js';

/**
 * @param {object} layer
 * @param {object|null} box su layerBox
 * @param {number} size lado de la plantilla
 * @param {'x'|'y'} axis 'x' centra en horizontal; 'y', en vertical
 * @returns patch de props, o null si la capa no tiene caja
 */
export function centerPatch(layer, box, size, axis) {
  if (!box || (axis !== 'x' && axis !== 'y')) return null;
  return axis === 'x'
    ? movePatch(layer, size / 2 - box.cx, 0)
    : movePatch(layer, 0, size / 2 - box.cy);
}
