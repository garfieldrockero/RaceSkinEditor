// Pinceladas sobre una capa «raster»: el trazo se pinta en un canvas propio y, al soltar, pasa a ser el
// recurso de la capa en un solo paso de deshacer. Los canvas ya entregados al documento no se vuelven a
// tocar: el historial y el compositor los comparan por identidad.

import { nextLayerId, canAddLayer, LAYER_LIMIT_MESSAGE } from './store.js';
import { LAYER_TYPE_NAMES } from './layers.js';

export const MIN_DIAMETER = 1;
export const MAX_DIAMETER = 512;
export const MAX_ASSET_PIXELS = 64 * 1024 * 1024; // el mismo tope que io/project.js
const SPACING = 0.1; // separación entre huellas, en diámetros
const PREVIEW_ID = '__stroke'; // id de capa y de recurso mientras dura el trazo

/** Reflejo de `y` respecto al eje horizontal y = c. */
export function mirrorY(y, c) {
  return 2 * c - y;
}

/**
 * ¿Se pueden unir con una línea dos puntos de la plantilla obtenidos con `pickUV`? `screenDistance` es
 * lo que se ha movido el puntero, en px de pantalla. Un salto grande en la plantilla para un movimiento
 * pequeño es un cambio de pieza o de isla de UV.
 */
export function joinsSamples(a, b, screenDistance) {
  const limit = Math.min(200, Math.max(48, screenDistance * 16));
  return Math.hypot(b.x - a.x, b.y - a.y) <= limit;
}

function newCanvas(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Huella del pincel: opaca hasta hardness * radio y desvanecida hasta el borde.
function dabSprite(color, diameter, hardness) {
  const side = Math.ceil(diameter) + 2;
  const sprite = newCanvas(side);
  const ctx = sprite.getContext('2d');
  const centre = side / 2;
  const radius = diameter / 2;
  if (hardness < 0.999) {
    const gradient = ctx.createRadialGradient(centre, centre, radius * Math.max(0, hardness), centre, centre, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, `${color}00`);
    ctx.fillStyle = gradient;
  } else {
    ctx.fillStyle = color;
  }
  ctx.beginPath();
  ctx.arc(centre, centre, radius, 0, Math.PI * 2);
  ctx.fill();
  return sprite;
}

/**
 * @param {object} options
 *   size: lado de la plantilla; base: imagen de partida de la capa o null;
 *   color: #rrggbb; diameter: px de plantilla; hardness y opacity: 0..1;
 *   erase: borra en vez de pintar; mirrorC: eje de simetría, o null para pintar en un solo sitio.
 */
export function createStroke({
  size, base = null, color = '#000000', diameter, hardness = 1, opacity = 1, erase = false, mirrorC = null,
}) {
  const width = Math.min(MAX_DIAMETER, Math.max(MIN_DIAMETER, diameter));
  const canvas = newCanvas(size); // base + trazo: lo que se ve y lo que se guarda
  const ctx = canvas.getContext('2d');
  if (base) ctx.drawImage(base, 0, 0, size, size);
  const coverage = newCanvas(size); // solo el trazo, sin la opacidad (que se aplica una vez)
  const cctx = coverage.getContext('2d');
  const paint = erase ? '#000000' : color.slice(0, 7);
  const sprite = dabSprite(paint, width, hardness);
  const half = sprite.width / 2;
  const spacing = Math.max(1, width * SPACING);
  let last = null;
  let carry = 0;
  let painted = false;
  let end = null; // último punto del trazo dentro de la plantilla
  let dirty = [null, null]; // zona pendiente: [directa, reflejada]

  function grow(slot, x, y) {
    const r = dirty[slot] ?? { x0: size, y0: size, x1: 0, y1: 0 };
    r.x0 = Math.min(r.x0, Math.max(0, Math.floor(x - half)));
    r.y0 = Math.min(r.y0, Math.max(0, Math.floor(y - half)));
    r.x1 = Math.max(r.x1, Math.min(size, Math.ceil(x + half)));
    r.y1 = Math.max(r.y1, Math.min(size, Math.ceil(y + half)));
    dirty[slot] = r;
  }

  function dab(x, y, slot) {
    if (x + half <= 0 || y + half <= 0 || x - half >= size || y - half >= size) return;
    cctx.drawImage(sprite, x - half, y - half);
    grow(slot, x, y);
    painted = true;
  }

  function stamp(x, y) {
    dab(x, y, 0);
    if (mirrorC !== null) dab(x, mirrorY(y, mirrorC), 1);
  }

  /** Añade un punto. Con `join` se une al anterior; sin él (o tras lift) empieza otra línea. */
  function to(x, y, join = true) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!join || !last) {
      stamp(x, y);
      carry = 0;
    } else {
      const dx = x - last.x;
      const dy = y - last.y;
      const length = Math.hypot(dx, dy);
      let at = spacing - carry;
      for (; at <= length; at += spacing) stamp(last.x + (dx * at) / length, last.y + (dy * at) / length);
      carry = length - (at - spacing);
    }
    last = { x, y };
    if (x >= 0 && y >= 0 && x <= size && y <= size) end = last;
  }

  /** Línea recta de `from` a `point` ({x, y}), con huella en los dos extremos. */
  function line(from, point) {
    to(from.x, from.y, false);
    to(point.x, point.y);
    stamp(point.x, point.y); // el espaciado puede quedarse corto del final
    carry = 0;
  }

  /** Lleva a `canvas` lo pintado desde la última vez. */
  function flush() {
    for (const r of dirty) {
      if (!r || r.x1 <= r.x0 || r.y1 <= r.y0) continue;
      // Apilar huellas en píxeles premultiplicados de 8 bits desvía el color hasta 1 nivel: se repone
      // el exacto sobre el alfa acumulado, que no cambia.
      cctx.globalCompositeOperation = 'source-atop';
      cctx.fillStyle = paint;
      cctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      cctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      ctx.clip();
      ctx.clearRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
      if (base) ctx.drawImage(base, 0, 0, size, size);
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      ctx.drawImage(coverage, 0, 0);
      ctx.restore();
    }
    dirty = [null, null];
    return canvas;
  }

  return {
    canvas,
    to,
    line,
    lift() {
      last = null;
    },
    flush,
    /** Último punto del trazo dentro de la plantilla, o null; `lift` no lo borra. */
    get end() {
      return end && { ...end };
    },
    get painted() {
      return painted;
    },
  };
}

function allLayers(doc) {
  return [...doc.layers, ...doc.spec.layers];
}

/**
 * ¿Cabe otro mapa de bits de size x size? `layerId` es la capa que va a cambiar de recurso: el antiguo
 * no cuenta si solo lo usa ella.
 */
export function canAddBitmap(doc, size, layerId = null) {
  const layers = allLayers(doc);
  const own = layers.find((layer) => layer.id === layerId)?.props.asset;
  const replaced = own !== undefined && layers.filter((layer) => layer.props.asset === own).length === 1 ? own : null;
  let pixels = size * size;
  for (const [id, asset] of doc.assets) {
    if (id !== replaced) pixels += asset.image.width * asset.image.height;
  }
  return pixels <= MAX_ASSET_PIXELS;
}

let assetCount = 0;

function freeAssetId(doc) {
  let id;
  do {
    assetCount += 1;
    id = `p${assetCount}`;
  } while (doc.assets.has(id));
  return id;
}

/**
 * Guarda un trazo terminado como recurso de la capa `layerId`, o en una capa «raster» nueva encima de
 * todas si es null. Es un solo paso de deshacer. Devuelve el id de la capa, o null si ya no existe.
 */
export function commitStroke(store, { layerId = null, image, target }) {
  const { doc } = store.getState();
  const list = target === 'spec' ? doc.spec.layers : doc.layers;
  if (layerId !== null && !list.some((layer) => layer.id === layerId)) return null;
  if (layerId === null && !canAddLayer(doc)) throw new TypeError(LAYER_LIMIT_MESSAGE);
  const asset = freeAssetId(doc);
  const name = LAYER_TYPE_NAMES.get('raster');
  store.dispatch({ type: 'addAsset', id: asset, image, name: `${name}.png`, mime: 'image/png' });
  if (layerId !== null) {
    store.dispatch({ type: 'updateLayer', id: layerId, target, patch: { props: { asset } } });
    return layerId;
  }
  const id = nextLayerId(store.getState().doc);
  store.dispatch({ type: 'addLayer', target, layer: { id, type: 'raster', name, props: { asset } } });
  return id;
}

/**
 * Estado que ve el compositor durante el trazo: la capa pintada (o una nueva) apunta al canvas del
 * trazo. La capa es un objeto nuevo en cada llamada, así el compositor sabe que ha cambiado.
 */
export function previewState(state, { layerId = null, image, target }) {
  const list = target === 'spec' ? state.doc.spec.layers : state.doc.layers;
  const assets = new Map(state.doc.assets);
  assets.set(PREVIEW_ID, { image, name: PREVIEW_ID, mime: 'image/png' });
  let layers;
  if (layerId === null) {
    layers = [...list, {
      id: PREVIEW_ID, type: 'raster', name: '', visible: true, locked: false, opacity: 1,
      blend: 'source-over', mirror: false, props: { asset: PREVIEW_ID },
    }];
  } else {
    layers = list.map((layer) => (layer.id === layerId ? { ...layer, props: { asset: PREVIEW_ID } } : layer));
  }
  const doc = target === 'spec'
    ? { ...state.doc, assets, spec: { layers } }
    : { ...state.doc, assets, layers };
  return { doc, selectedId: state.selectedId, target, revision: state.revision };
}

/** Color #rrggbb del píxel (x, y) del canvas, o null si está fuera o es transparente. */
export function sampleColor(canvas, x, y) {
  const px = Math.floor(x);
  const py = Math.floor(y);
  if (!(px >= 0 && py >= 0 && px < canvas.width && py < canvas.height)) return null;
  const [r, g, b, a] = canvas.getContext('2d').getImageData(px, py, 1, 1).data;
  if (a === 0) return null;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
