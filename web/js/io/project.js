// Proyecto .skinproj: ZIP con project.json + assets/<id>.png.
// validateProject comprueba el esquema completo y devuelve una copia limpia (solo campos conocidos).

import { IoError } from './errors.js';
import { encodeZip, readZip } from './zip.js';

export const BLEND_MODES = Object.freeze([
  'source-over', 'source-in', 'source-out', 'source-atop',
  'destination-over', 'destination-in', 'destination-out', 'destination-atop',
  'lighter', 'copy', 'xor',
  'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion',
  'hue', 'saturation', 'color', 'luminosity',
]);

const BLEND_SET = new Set(BLEND_MODES);
export const MIRROR_MODES = Object.freeze(['legible', 'espejo']);
/** Modo de la copia simétrica: cualquier valor que no sea 'espejo' se trata como 'legible'. */
export function normalizeMirrorMode(value) {
  return value === 'espejo' ? 'espejo' : 'legible';
}
/** Color del tinte de una capa de imagen: #rrggbb o #rrggbbaa, o null si falta o no es válido. */
export function normalizeTint(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value) ? value : null;
}
const ID_RE = /^[a-z0-9_-]{1,32}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const MAX_STRING = 200;
const MAX_LAYERS = 500;
const MAX_ASSETS = 200;
const MAX_PROPS_DEPTH = 4;
const MAX_PROPS_KEYS = 64;
const MAX_PROPS_ARRAY = 256;
const MAX_PROJECT_JSON = 4 * 1024 * 1024;
const MAX_ASSET_BYTES = 80 * 1024 * 1024;
// Todo el ZIP descomprimido (r-parsers-2 N2: un proyecto razonable, muy por debajo de la RAM).
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_ASSET_SIDE = 4096;
// Suma de píxeles de todos los recursos: decodificados ocupan 4 bytes cada uno (unos 256 MiB).
const MAX_ASSET_PIXELS = 64 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** type -> validateProps(props, ctx) ; ctx = { assets: Set<string> } */
const layerTypes = new Map();

function fail(message) {
  throw new IoError('project_invalid', `Proyecto no válido: ${message}`);
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function cleanString(v, where) {
  if (typeof v !== 'string') fail(`${where} debe ser texto.`);
  if (v.length > MAX_STRING) fail(`${where} supera los ${MAX_STRING} caracteres.`);
  return v;
}

function cleanId(v, where) {
  if (typeof v !== 'string' || !ID_RE.test(v)) fail(`${where} debe cumplir ${ID_RE.source}.`);
  return v;
}

/** Copia profunda y acotada de un valor JSON (para props). */
function cleanJson(v, depth, where) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(`${where} contiene un número no finito.`);
    return v;
  }
  if (typeof v === 'string') return cleanString(v, where);
  if (depth >= MAX_PROPS_DEPTH) fail(`${where} está demasiado anidado.`);
  if (Array.isArray(v)) {
    if (v.length > MAX_PROPS_ARRAY) fail(`${where} tiene demasiados elementos.`);
    return v.map((item) => cleanJson(item, depth + 1, where));
  }
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (keys.length > MAX_PROPS_KEYS) fail(`${where} tiene demasiadas propiedades.`);
    const out = {};
    for (const key of keys) {
      if (key === '__proto__' || key.length > 64) fail(`${where} tiene una clave no permitida.`);
      out[key] = cleanJson(v[key], depth + 1, where);
    }
    return out;
  }
  return fail(`${where} contiene un valor que no es JSON.`);
}

/** Objeto nuevo solo con las claves de `keys` presentes en `source`. */
export function pickProps(source, keys) {
  const out = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

/**
 * Registra el validador de `props` de un tipo de capa. El validador recibe (props, ctx) y puede lanzar
 * IoError (o cualquier error, que se convierte en project_invalid) o devolver las props saneadas, que
 * deben llevar solo las claves de su tipo; si devuelve undefined se usa la copia saneada genérica.
 */
export function registerLayerType(type, validateProps) {
  if (typeof type !== 'string' || !ID_RE.test(type)) {
    throw new TypeError('registerLayerType: tipo no válido');
  }
  if (typeof validateProps !== 'function') {
    throw new TypeError('registerLayerType: validateProps debe ser una función');
  }
  layerTypes.set(type, validateProps);
}

registerLayerType('fill', (props) => {
  if (typeof props.color !== 'string' || !COLOR_RE.test(props.color)) {
    fail('una capa de relleno necesita un color #rrggbb o #rrggbbaa.');
  }
  return pickProps(props, ['color']);
});

registerLayerType('image', (props, ctx) => {
  if (typeof props.asset !== 'string' || !ctx.assets.has(props.asset)) {
    fail('una capa de imagen apunta a un recurso que no existe en el proyecto.');
  }
  for (const key of ['flipX', 'flipY']) {
    if (props[key] !== undefined && typeof props[key] !== 'boolean') {
      fail(`«${key}» debe ser verdadero o falso.`);
    }
  }
  return {
    ...pickProps(props, ['asset', 'x', 'y', 'w', 'h', 'rotation', 'flipX', 'flipY']),
    tint: normalizeTint(props.tint),
  };
});

function validateLayer(layer, where, ctx, seenIds) {
  if (!isPlainObject(layer)) fail(`${where} no es un objeto.`);
  const id = cleanId(layer.id, `${where}.id`);
  if (seenIds.has(id)) fail(`${where}: el id «${id}» está repetido.`);
  seenIds.add(id);
  const type = cleanId(layer.type, `${where}.type`);
  const validator = layerTypes.get(type);
  if (validator === undefined) fail(`${where}: tipo de capa desconocido «${type}».`);
  const name = cleanString(layer.name, `${where}.name`);
  if (typeof layer.visible !== 'boolean') fail(`${where}.visible debe ser verdadero o falso.`);
  if (typeof layer.locked !== 'boolean') fail(`${where}.locked debe ser verdadero o falso.`);
  if (typeof layer.opacity !== 'number' || !Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) {
    fail(`${where}.opacity debe estar entre 0 y 1.`);
  }
  if (typeof layer.blend !== 'string' || !BLEND_SET.has(layer.blend)) {
    fail(`${where}.blend no es un modo de fusión válido.`);
  }
  if (layer.mirror !== undefined && typeof layer.mirror !== 'boolean') {
    fail(`${where}.mirror debe ser verdadero o falso.`);
  }
  const mirrorMode = normalizeMirrorMode(layer.mirrorMode);
  if (!isPlainObject(layer.props)) fail(`${where}.props debe ser un objeto.`);
  let props = cleanJson(layer.props, 0, `${where}.props`);
  let returned;
  try {
    returned = validator(props, ctx);
  } catch (e) {
    if (e instanceof IoError) throw e;
    fail(`${where}: propiedades no válidas para el tipo «${type}».`);
  }
  if (returned !== undefined) {
    if (!isPlainObject(returned)) fail(`${where}: propiedades no válidas para el tipo «${type}».`);
    props = returned;
  }
  return {
    id, type, name, visible: layer.visible, locked: layer.locked, opacity: layer.opacity, blend: layer.blend,
    mirror: layer.mirror === true, mirrorMode, props,
  };
}

/**
 * Valida el esquema y devuelve una copia limpia. Lanza IoError('project_invalid') si algo no cuadra.
 * @param {unknown} obj
 */
export function validateProject(obj) {
  if (!isPlainObject(obj)) fail('la raíz debe ser un objeto.');
  if (obj.format !== 'skinsiracing-project') fail('no es un proyecto de Race Skin Editor (campo format).');
  if (obj.version !== 1) fail('versión de proyecto no soportada (se esperaba la 1).');
  const car = cleanId(obj.car, 'car');
  if (!Number.isInteger(obj.size) || obj.size < 512 || obj.size > 4096) {
    fail('size debe ser un entero entre 512 y 4096.');
  }
  if (!Array.isArray(obj.layers)) fail('layers debe ser una lista.');
  if (!isPlainObject(obj.spec) || !Array.isArray(obj.spec.layers)) fail('spec.layers debe ser una lista.');
  if (obj.layers.length + obj.spec.layers.length > MAX_LAYERS) {
    fail(`hay demasiadas capas (el máximo es ${MAX_LAYERS}).`);
  }
  if (!isPlainObject(obj.assets)) fail('assets debe ser un objeto.');
  const assetIds = Object.keys(obj.assets);
  if (assetIds.length > MAX_ASSETS) fail(`hay demasiados recursos (el máximo es ${MAX_ASSETS}).`);

  const assets = {};
  for (const id of assetIds) {
    cleanId(id, 'un id de recurso');
    if (id === '__proto__') fail('id de recurso no permitido.');
    const asset = obj.assets[id];
    if (!isPlainObject(asset)) fail(`el recurso «${id}» no es un objeto.`);
    if (asset.mime !== 'image/png') fail(`el recurso «${id}» debe ser image/png.`);
    assets[id] = { mime: 'image/png', name: cleanString(asset.name, `assets.${id}.name`) };
  }

  const ctx = { assets: new Set(assetIds) };
  const seenPaint = new Set();
  const layers = obj.layers.map((l, i) => validateLayer(l, `layers[${i}]`, ctx, seenPaint));
  const seenSpec = new Set();
  const specLayers = obj.spec.layers.map((l, i) => validateLayer(l, `spec.layers[${i}]`, ctx, seenSpec));

  return { format: 'skinsiracing-project', version: 1, car, size: obj.size, layers, spec: { layers: specLayers }, assets };
}

/**
 * Comprueba la firma PNG y la cabecera IHDR (dimensiones) sin decodificar nada.
 * @param {Uint8Array} bytes
 * @param {string} label nombre para el mensaje
 */
export function checkPngHeader(bytes, label = 'imagen') {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33) {
    throw new IoError('project_asset', `El recurso «${label}» no es un PNG válido.`);
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new IoError('project_asset', `El recurso «${label}» no es un PNG válido (firma incorrecta).`);
    }
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isIhdr = dv.getUint32(8, false) === 13 && dv.getUint32(12, false) === 0x49484452;
  if (!isIhdr) throw new IoError('project_asset', `El recurso «${label}» no es un PNG válido (sin cabecera IHDR).`);
  const w = dv.getUint32(16, false);
  const h = dv.getUint32(20, false);
  if (w < 1 || h < 1 || w > MAX_ASSET_SIDE || h > MAX_ASSET_SIDE) {
    throw new IoError('project_asset', `El recurso «${label}» mide ${w}x${h} y el máximo es ${MAX_ASSET_SIDE}x${MAX_ASSET_SIDE}.`);
  }
  return { width: w, height: h };
}

/** Comprueba cada recurso y que entre todos no pasen de MAX_ASSET_PIXELS, sin decodificar ninguno. */
function checkAssets(assets) {
  let pixels = 0;
  for (const [id, bytes] of assets) {
    const { width, height } = checkPngHeader(bytes, id);
    pixels += width * height;
    if (pixels > MAX_ASSET_PIXELS) {
      throw new IoError('project_asset', 'Las imágenes del proyecto suman más de 64 megapíxeles.');
    }
  }
}

/**
 * @param {object} project
 * @param {Map<string, Uint8Array>} assets id -> bytes PNG
 * @returns {Promise<Uint8Array>}
 */
export async function packProject(project, assets) {
  const clean = validateProject(project);
  if (!(assets instanceof Map)) throw new IoError('project_asset', 'Los recursos del proyecto deben ser un Map.');
  const declared = Object.keys(clean.assets);
  for (const id of assets.keys()) {
    if (!Object.prototype.hasOwnProperty.call(clean.assets, id)) {
      throw new IoError('project_asset', `El recurso «${id}» no está declarado en el proyecto.`);
    }
  }
  // Mismos topes que al abrir: no se guarda un proyecto que luego no se pueda leer.
  const json = new TextEncoder().encode(JSON.stringify(clean));
  if (json.length > MAX_PROJECT_JSON) {
    throw new IoError('project_invalid', 'El proyecto tiene demasiados datos de capas para guardarlo (más de 4 MiB).');
  }
  const entries = [{ name: 'project.json', data: json }];
  let total = json.length;
  for (const id of declared) {
    const bytes = assets.get(id);
    if (bytes === undefined) throw new IoError('project_missing', `Falta el recurso «${id}» del proyecto.`);
    if (bytes.length > MAX_ASSET_BYTES) {
      throw new IoError('project_asset', `La imagen «${clean.assets[id].name}» ocupa más de 80 MiB.`);
    }
    total += bytes.length;
    entries.push({ name: `assets/${id}.png`, data: bytes });
  }
  if (total > MAX_TOTAL_BYTES) {
    throw new IoError('project_asset', 'El proyecto ocupa más de 256 MiB. Elimina alguna imagen o usa una más pequeña.');
  }
  checkAssets(assets);
  return encodeZip(entries);
}

/**
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {Promise<{project: object, assets: Map<string, Uint8Array>}>}
 */
export async function unpackProject(buffer) {
  const files = await readZip(buffer, {
    maxEntries: MAX_ASSETS + 8,
    maxEntryBytes: MAX_ASSET_BYTES,
    maxTotalBytes: MAX_TOTAL_BYTES,
    entryLimit: (name) => {
      if (name === 'project.json') return MAX_PROJECT_JSON;
      if (/^assets\/[a-z0-9_-]{1,32}\.png$/.test(name)) return MAX_ASSET_BYTES;
      return 0; // cualquier otra entrada con contenido se rechaza
    },
  });
  const raw = files.get('project.json');
  if (raw === undefined) throw new IoError('project_missing', 'El ZIP no contiene project.json: no es un proyecto.');
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch (_e) {
    throw new IoError('project_invalid', 'Proyecto no válido: project.json no es JSON correcto.');
  }
  const project = validateProject(parsed);
  const assets = new Map();
  for (const id of Object.keys(project.assets)) {
    const bytes = files.get(`assets/${id}.png`);
    if (bytes === undefined) throw new IoError('project_missing', `Falta el recurso «${id}» del proyecto.`);
    assets.set(id, bytes);
  }
  checkAssets(assets);
  return { project, assets };
}
