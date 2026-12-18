// Tipos de capa: validadores de `props`, fuentes disponibles y nombres de ficheros de la plantilla.
// Al importar este módulo los validadores quedan registrados en io/project.js (registerLayerType).
//
// Convenciones de `props`:
//   - coordenadas y tamaños en píxeles de la plantilla; ángulos y `rotation` en grados (sentido horario);
//   - rect: (x, y) es la esquina superior izquierda y gira sobre su centro; ellipse gira sobre (cx, cy);
//   - image: (x, y, w, h) como rect; si faltan, 0, 0 y el tamaño natural de la imagen;
//   - text: (x, y) es el punto de anclaje (centro vertical; `align` decide el horizontal) y gira sobre él;
//   - stripes: con angle 0 las franjas son verticales y la primera empieza en x = offset; el giro es sobre
//     el centro de la plantilla.

import { MIRROR_MODES, normalizeMirrorMode, normalizeTint, pickProps, registerLayerType } from '../io/project.js';
import { IoError } from '../io/errors.js';

// El modo de la copia simétrica (campo `mirrorMode` de la capa) se valida también desde aquí.
export { MIRROR_MODES, normalizeMirrorMode, normalizeTint };

const STICKER_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Valores iniciales de los efectos de pegatina de un texto (los usa el panel de propiedades). */
export const STICKER_DEFAULTS = Object.freeze({
  plate: Object.freeze({ color: '#ffffff', padding: 24, radius: 16 }),
  outline: Object.freeze({ color: '#000000', width: 6 }),
  cutBorder: Object.freeze({ color: '#ffffff', width: 18 }),
  shadow: Object.freeze({ color: '#000000', blur: 12, dx: 6, dy: 6, opacity: 0.5 }),
});

function stickerObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stickerColor(value) {
  return typeof value === 'string' && STICKER_COLOR_RE.test(value) ? value : null;
}

function stickerRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** Placa de fondo: null si falta o algo no es válido. */
export function normalizePlate(value) {
  if (!stickerObject(value)) return null;
  const color = stickerColor(value.color);
  const padding = stickerRange(value.padding, 0, 400);
  const radius = stickerRange(value.radius, 0, 400);
  if (color === null || padding === null || radius === null) return null;
  return { color, padding, radius };
}

/** Contorno de las letras: null si falta o algo no es válido. */
export function normalizeOutline(value) {
  if (!stickerObject(value)) return null;
  const color = stickerColor(value.color);
  const width = stickerRange(value.width, 1, 100);
  if (color === null || width === null) return null;
  return { color, width };
}

/** Borde recortado: null si falta o algo no es válido; el color ausente queda blanco. */
export function normalizeCutBorder(value) {
  if (!stickerObject(value)) return null;
  const color = value.color === undefined ? '#ffffff' : stickerColor(value.color);
  const width = stickerRange(value.width, 1, 200);
  if (color === null || width === null) return null;
  return { color, width };
}

/** Sombra del conjunto: null si falta o algo no es válido. */
export function normalizeShadow(value) {
  if (!stickerObject(value)) return null;
  const color = stickerColor(value.color);
  const blur = stickerRange(value.blur, 0, 100);
  const dx = stickerRange(value.dx, -200, 200);
  const dy = stickerRange(value.dy, -200, 200);
  const opacity = stickerRange(value.opacity, 0, 1);
  if (color === null || blur === null || dx === null || dy === null || opacity === null) return null;
  return { color, blur, dx, dy, opacity };
}

/** Las cuatro propiedades de estilo de pegatina de una capa de texto, ya saneadas. */
export function normalizeTextSticker(props) {
  const p = stickerObject(props) ? props : {};
  return {
    plate: normalizePlate(p.plate),
    outline: normalizeOutline(p.outline),
    cutBorder: normalizeCutBorder(p.cutBorder),
    shadow: normalizeShadow(p.shadow),
  };
}

// Familias libres de carreras servidas desde web/fonts/ (ver css/fonts.css y fonts/VENDOR.md).
const WEB_FONTS = [
  ['Orbitron', '"Orbitron", sans-serif'],
  ['Russo One', '"Russo One", sans-serif'],
  ['Bebas Neue', '"Bebas Neue", sans-serif'],
  ['Teko', '"Teko", sans-serif'],
  ['Rajdhani', '"Rajdhani", sans-serif'],
  ['Exo 2', '"Exo 2", sans-serif'],
  ['Racing Sans One', '"Racing Sans One", sans-serif'],
  ['Black Ops One', '"Black Ops One", sans-serif'],
  ['Saira Stencil One', '"Saira Stencil One", sans-serif'],
  ['Anton', '"Anton", sans-serif'],
  ['Bungee', '"Bungee", sans-serif'],
];

/** Ids de las familias web (las que tienen @font-face en css/fonts.css). */
export const WEB_FONT_IDS = Object.freeze(WEB_FONTS.map(([id]) => id));

/** Fuentes admitidas en capas de texto. `id` es lo que se guarda en props.font. */
export const FONTS = Object.freeze([
  ...WEB_FONTS,
  ['system-ui', 'system-ui, sans-serif'],
  ['sans-serif', 'sans-serif'],
  ['serif', 'serif'],
  ['monospace', 'monospace'],
  ['Arial', 'Arial, sans-serif'],
  ['Arial Black', '"Arial Black", sans-serif'],
  ['Impact', 'Impact, sans-serif'],
  ['Verdana', 'Verdana, sans-serif'],
  ['Georgia', 'Georgia, serif'],
  ['Courier New', '"Courier New", monospace'],
  ['Segoe UI', '"Segoe UI", sans-serif'],
  ['DejaVu Sans', '"DejaVu Sans", sans-serif'],
  ['Liberation Sans', '"Liberation Sans", sans-serif'],
  ['Noto Sans', '"Noto Sans", sans-serif'],
].map(([id, css]) => Object.freeze({ id, css })));

export const FONT_CSS = new Map(FONTS.map((f) => [f.id, f.css]));

/** Tipos con caja propia que admiten volteo horizontal y vertical (props flipX y flipY). */
export const FLIP_TYPES = new Set(['rect', 'ellipse', 'gradient', 'text', 'image']);

export const LAYER_TYPE_NAMES = new Map([
  ['fill', 'Relleno'],
  ['rect', 'Rectángulo'],
  ['ellipse', 'Elipse'],
  ['stripes', 'Franjas'],
  ['gradient', 'Degradado'],
  ['text', 'Texto'],
  ['image', 'Imagen'],
  ['pattern', 'Diseño oficial'],
  ['raster', 'Pintura a mano'],
]);

/** Rutas tal como aparecen en `manifest.files`; son los nombres que recibe getTemplateImage. */
export const SPEC_BASE_FILE = 'spec_base.png';

export function patternFile(index) {
  return `patterns/${String(index).padStart(3, '0')}.png`;
}

/**
 * Ficheros de plantilla que necesitan las capas de un estado: los patrones oficiales
 * visibles. Un diseño propio (`pattern` con `props.asset`) usa su recurso y no pide
 * `patterns/NNN.png`.
 */
export function templateFilesForLayers(layers) {
  if (!Array.isArray(layers)) return [];
  return layers
    .filter((layer) => layer?.visible && layer.type === 'pattern' && typeof layer.props?.asset !== 'string')
    .map((layer) => patternFile(layer.props.index));
}

const COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const MAX_COORD = 1e6;

function fail(message) {
  throw new IoError('project_invalid', `Proyecto no válido: ${message}`);
}

function num(props, key, min = -MAX_COORD, max = MAX_COORD) {
  const v = props[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    fail(`«${key}» debe ser un número entre ${min} y ${max}.`);
  }
}

function optionalNum(props, key, min, max) {
  if (props[key] !== undefined) num(props, key, min, max);
}

function optionalBool(props, key) {
  if (props[key] !== undefined && typeof props[key] !== 'boolean') {
    fail(`«${key}» debe ser verdadero o falso.`);
  }
}

function color(v) {
  if (typeof v !== 'string' || !COLOR_RE.test(v)) fail('un color debe ser #rrggbb o #rrggbbaa.');
}

function colorList(v, min, max) {
  if (!Array.isArray(v) || v.length < min || v.length > max) {
    fail(min === max ? `se necesitan ${min} colores.` : `se necesitan entre ${min} y ${max} colores.`);
  }
  v.forEach(color);
}

function assetRef(props, ctx) {
  if (typeof props.asset !== 'string' || !ctx.assets.has(props.asset)) {
    fail('una capa apunta a un recurso que no existe en el proyecto.');
  }
}

const VALIDATORS = new Map([
  ['fill', (p) => {
    color(p.color);
    return pickProps(p, ['color']);
  }],
  ['rect', (p) => {
    num(p, 'x');
    num(p, 'y');
    num(p, 'w', 0);
    num(p, 'h', 0);
    num(p, 'rotation');
    num(p, 'radius', 0);
    color(p.color);
    optionalBool(p, 'flipX');
    optionalBool(p, 'flipY');
    return pickProps(p, ['x', 'y', 'w', 'h', 'rotation', 'color', 'radius', 'flipX', 'flipY']);
  }],
  ['ellipse', (p) => {
    num(p, 'cx');
    num(p, 'cy');
    num(p, 'rx', 0);
    num(p, 'ry', 0);
    num(p, 'rotation');
    color(p.color);
    optionalBool(p, 'flipX');
    optionalBool(p, 'flipY');
    return pickProps(p, ['cx', 'cy', 'rx', 'ry', 'rotation', 'color', 'flipX', 'flipY']);
  }],
  ['stripes', (p) => {
    num(p, 'angle');
    // width >= 1 limita el número de franjas que hay que dibujar.
    num(p, 'width', 1);
    num(p, 'gap', 0);
    num(p, 'offset');
    colorList(p.colors, 1, 4);
    return { ...pickProps(p, ['angle', 'width', 'gap', 'offset']), colors: [...p.colors] };
  }],
  ['gradient', (p) => {
    num(p, 'x0');
    num(p, 'y0');
    num(p, 'x1');
    num(p, 'y1');
    if (!Array.isArray(p.stops) || p.stops.length < 2 || p.stops.length > 8) {
      fail('un degradado necesita entre 2 y 8 paradas.');
    }
    for (const stop of p.stops) {
      if (stop === null || typeof stop !== 'object') fail('parada de degradado no válida.');
      num(stop, 'offset', 0, 1);
      color(stop.color);
    }
    optionalBool(p, 'flipX');
    optionalBool(p, 'flipY');
    return {
      ...pickProps(p, ['x0', 'y0', 'x1', 'y1', 'flipX', 'flipY']),
      stops: p.stops.map((stop) => ({ offset: stop.offset, color: stop.color })),
    };
  }],
  ['text', (p) => {
    if (typeof p.text !== 'string' || p.text.length > 200) fail('el texto admite hasta 200 caracteres.');
    if (!FONT_CSS.has(p.font)) fail('la fuente no está en la lista admitida.');
    num(p, 'size', 1, 4096);
    num(p, 'weight', 1, 1000);
    num(p, 'x');
    num(p, 'y');
    num(p, 'rotation');
    color(p.color);
    if (p.align !== 'left' && p.align !== 'center' && p.align !== 'right') {
      fail('la alineación debe ser left, center o right.');
    }
    optionalBool(p, 'flipX');
    optionalBool(p, 'flipY');
    return {
      ...pickProps(p, ['text', 'font', 'size', 'weight', 'x', 'y', 'rotation', 'color', 'align', 'flipX', 'flipY']),
      ...normalizeTextSticker(p),
    };
  }],
  ['image', (p, ctx) => {
    assetRef(p, ctx);
    optionalNum(p, 'x');
    optionalNum(p, 'y');
    optionalNum(p, 'w', 0);
    optionalNum(p, 'h', 0);
    optionalNum(p, 'rotation');
    optionalBool(p, 'flipX');
    optionalBool(p, 'flipY');
    return {
      ...pickProps(p, ['asset', 'x', 'y', 'w', 'h', 'rotation', 'flipX', 'flipY']),
      tint: normalizeTint(p.tint),
    };
  }],
  ['pattern', (p, ctx) => {
    colorList(p.colors, 3, 3);
    if (typeof p.asset === 'string') {
      assetRef(p, ctx);
      return { asset: p.asset, colors: [...p.colors] };
    }
    if (p.asset !== undefined && p.asset !== null) fail('«asset» debe ser un identificador de recurso.');
    if (!Number.isInteger(p.index) || p.index < 0 || p.index > 999) fail('número de patrón no válido.');
    return { index: p.index, colors: [...p.colors] };
  }],
  ['raster', (p, ctx) => {
    assetRef(p, ctx);
    return pickProps(p, ['asset']);
  }],
]);

// Cada validador devuelve las props sin claves ajenas a su tipo: es lo que usa validateProject.
for (const [type, validator] of VALIDATORS) registerLayerType(type, validator);

/** Color de la miniatura de una capa: solo #rrggbb o #rrggbbaa, porque acaba en una propiedad CSS. */
export function swatchOf(layer) {
  const p = layer.props;
  const value = p.color ?? p.colors?.[0] ?? p.stops?.[0]?.color;
  return typeof value === 'string' && COLOR_RE.test(value) ? value : '';
}

/**
 * Valida las props de un tipo de capa. Lanza IoError('project_invalid').
 * @param {string} type
 * @param {object} props
 * @param {{has(id: string): boolean}} assets ids de recursos disponibles (sirve un Map o un Set)
 */
export function validateLayerProps(type, props, assets) {
  const validator = VALIDATORS.get(type);
  if (validator === undefined) fail(`tipo de capa desconocido «${type}».`);
  if (props === null || typeof props !== 'object' || Array.isArray(props)) fail('props debe ser un objeto.');
  validator(props, { assets });
}
