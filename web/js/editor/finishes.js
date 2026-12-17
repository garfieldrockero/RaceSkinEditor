// Acabados del spec map: R = metal, G = rugosidad, B = barniz, escritos como un color #rrggbb.
// Los valores son una propuesta del proyecto, no oficiales: se prueban en iRacing.

import { normalizeMirrorMode } from './layers.js';

/** Barniz de los acabados: 0, como los spec de fábrica. */
export const CLEARCOAT = 0;

const byte = (value) => Math.min(255, Math.max(0, Math.round(Number(value) || 0)));

export function channelsToColor(r, g, b) {
  return `#${[r, g, b].map((v) => byte(v).toString(16).padStart(2, '0')).join('')}`;
}

/** [r, g, b] de un color #rrggbb (se ignora el alfa de #rrggbbaa). */
export function colorToChannels(color) {
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(color)) {
    throw new TypeError('Color no válido.');
  }
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}

export const FINISHES = Object.freeze([
  ['gloss', 'Brillo', 0, 16],
  ['satin', 'Satinado', 0, 96],
  ['matte', 'Mate', 0, 200],
  ['metallic', 'Metalizado', 200, 60],
  ['chrome', 'Cromo', 255, 0],
].map(([id, label, metal, roughness]) => Object.freeze({
  id, label, color: channelsToColor(metal, roughness, CLEARCOAT),
})));

/** Id de la capa de acabado que acompaña a una capa de pintura. */
export function finishIdFor(paintLayerId) {
  return `f-${paintLayerId}`;
}

// Cada entrada devuelve [tipo, props] de la capa de acabado.
const SHAPES = new Map([
  ['fill', (p, color) => ['fill', { color }]],
  // El patrón cubre toda la plantilla.
  ['pattern', (p, color) => ['fill', { color }]],
  ['rect', (p, color) => ['rect', { ...p, color }]],
  ['ellipse', (p, color) => ['ellipse', { ...p, color }]],
  ['text', (p, color) => ['text', { ...p, color }]],
  ['stripes', (p, color) => ['stripes', { ...p, colors: p.colors.map(() => color) }]],
  ['gradient', (p, color) => ['gradient', { ...p, stops: p.stops.map((s) => ({ offset: s.offset, color })) }]],
]);

/**
 * Capa de spec con la forma de `paintLayer` y el color del acabado. Es una copia: no la sigue después.
 * null para image y raster (van con tintImage y un recurso nuevo).
 */
export function finishLayerFor(paintLayer, color) {
  const shape = SHAPES.get(paintLayer.type);
  if (!shape) return null;
  colorToChannels(color); // valida
  const [type, props] = shape(paintLayer.props, color);
  return {
    id: finishIdFor(paintLayer.id),
    type,
    name: `Acabado de ${paintLayer.name}`.slice(0, 200),
    visible: paintLayer.visible,
    locked: false,
    opacity: 1,
    blend: 'source-over',
    mirror: paintLayer.mirror === true,
    mirrorMode: normalizeMirrorMode(paintLayer.mirrorMode),
    props,
  };
}

/** Canvas del tamaño de la imagen, con su alfa y el color plano. */
export function tintImage(image, color) {
  colorToChannels(color); // valida
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!(width >= 1 && height >= 1 && width <= 4096 && height <= 4096)) {
    throw new TypeError('Imagen de tamaño no válido.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, width, height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color.slice(0, 7);
  ctx.fillRect(0, 0, width, height);
  return canvas;
}
