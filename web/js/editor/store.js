// Documento del editor con deshacer/rehacer. Todo cambio pasa por dispatch().
//
// Estado: { doc, selectedId, target: 'paint'|'spec', revision }.
// doc: el project.json en memoria, con `assets: Map<id, {image, name, mime}>`, donde `image` es un
// ImageBitmap, HTMLImageElement o canvas, y `mime` es siempre image/png (el formato en que se guarda).
// Las capas y listas del estado están congeladas; el Map de recursos se trata como inmutable.
//
// Acciones sobre capas: actúan en la lista de `action.target` o, si falta, en la de `state.target`.
// `coalesce`: las acciones seguidas con la misma clave forman un solo paso de deshacer. La clave debe ser
// distinta en cada gesto (por ejemplo "drag-17"), o dos arrastres seguidos se unirían.
// Las acciones no válidas lanzan TypeError o IoError y no cambian nada.

import { BLEND_MODES } from '../io/project.js';
import {
  LAYER_TYPE_NAMES, MIRROR_MODES, normalizeMirrorMode, normalizeTint, validateLayerProps,
} from './layers.js';

export const MAX_HISTORY = 100;
// Los mapas de bits que solo retiene el historial (una pincelada de 2048x2048 son 16 MiB): al pasarse se
// olvidan los pasos más antiguos.
export const MAX_HISTORY_PIXELS = 192 * 1024 * 1024;
const MAX_LAYERS = 500;
export const LAYER_LIMIT_MESSAGE = `No se admiten más de ${MAX_LAYERS} capas.`;

/** ¿Cabe una capa más en el documento? Se cuentan las de pintura y las del spec. */
export function canAddLayer(doc) {
  return doc.layers.length + doc.spec.layers.length < MAX_LAYERS;
}
const MAX_ASSETS = 200;
const MAX_STRING = 200;
const ID_RE = /^[a-z0-9_-]{1,32}$/;
const PATCH_KEYS = new Set(['name', 'visible', 'locked', 'opacity', 'blend', 'mirror', 'mirrorMode', 'props']);

/** ¿Sirve este texto como id de capa o de recurso? */
export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function createEmptyDoc(car, size = 2048) {
  return {
    format: 'skinsiracing-project', version: 1, car, size, layers: [], spec: { layers: [] }, assets: new Map(),
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

function makeDoc(base, layers, specLayers, assets) {
  return Object.freeze({
    format: base.format,
    version: base.version,
    car: base.car,
    size: base.size,
    layers: Object.freeze(layers),
    spec: Object.freeze({ layers: Object.freeze(specLayers) }),
    assets,
  });
}

function importDoc(doc) {
  if (doc === null || typeof doc !== 'object') throw new TypeError('Documento no válido.');
  if (!Array.isArray(doc.layers) || !Array.isArray(doc.spec?.layers)) {
    throw new TypeError('El documento necesita las listas layers y spec.layers.');
  }
  const copy = (layer) => {
    const cloned = structuredClone(layer);
    if (cloned.type === 'image' && cloned.props !== null && typeof cloned.props === 'object'
      && !Array.isArray(cloned.props)) {
      cloned.props = { ...cloned.props, tint: normalizeTint(cloned.props.tint) };
    }
    return deepFreeze({
      mirror: false, ...cloned, mirrorMode: normalizeMirrorMode(cloned.mirrorMode),
    });
  };
  return makeDoc(
    { format: 'skinsiracing-project', version: 1, car: doc.car, size: doc.size },
    doc.layers.map(copy),
    doc.spec.layers.map(copy),
    importAssets(doc.assets),
  );
}

function makeAsset(image, name, mime) {
  if (image === null || typeof image !== 'object') throw new TypeError('Recurso: falta la imagen.');
  if (typeof name !== 'string' || name.length > MAX_STRING) {
    throw new TypeError('Recurso: el nombre debe ser un texto de hasta 200 caracteres.');
  }
  if (mime !== 'image/png') throw new TypeError('Recurso: el tipo debe ser image/png.');
  return Object.freeze({ image, name, mime });
}

function importAssets(assets) {
  if (assets === undefined) return new Map();
  if (!(assets instanceof Map)) throw new TypeError('doc.assets debe ser un Map de id a {image, name, mime}.');
  return new Map([...assets].map(([id, a]) => [id, makeAsset(a?.image, a?.name, a?.mime)]));
}

function listOf(doc, target) {
  return target === 'spec' ? doc.spec.layers : doc.layers;
}

function withList(doc, target, list) {
  return target === 'spec'
    ? makeDoc(doc, doc.layers, list, doc.assets)
    : makeDoc(doc, list, doc.spec.layers, doc.assets);
}

function referencedAssets(doc) {
  const ids = new Set();
  for (const list of [doc.layers, doc.spec.layers]) {
    for (const layer of list) {
      if (typeof layer.props?.asset === 'string') ids.add(layer.props.asset);
    }
  }
  return ids;
}

/**
 * Quita del documento nuevo los recursos que acaban de quedarse sin capa. Las instantáneas del historial
 * conservan su propio Map, así que deshacer los recupera, y se liberan cuando el historial los olvida.
 */
function dropOrphans(prev, next) {
  const kept = referencedAssets(next);
  const orphans = [...referencedAssets(prev)].filter((id) => !kept.has(id) && next.assets.has(id));
  if (orphans.length === 0) return next;
  const assets = new Map(next.assets);
  for (const id of orphans) assets.delete(id);
  return makeDoc(next, next.layers, next.spec.layers, assets);
}

/** Instantánea sin recursos que ninguna capa use, para que no se acumulen en el historial. */
function pruneAssets(doc) {
  const used = referencedAssets(doc);
  if ([...doc.assets.keys()].every((id) => used.has(id))) return doc;
  return makeDoc(doc, doc.layers, doc.spec.layers, new Map([...doc.assets].filter(([id]) => used.has(id))));
}

/** Primer id libre "l<n>" en las dos listas. */
// Never hands out an id still named by a layer or by a finish copy `f-l<n>`: a copy left behind by a deleted
// paint layer must not be attributed to a new layer that reuses its id.
export function nextLayerId(doc) {
  let max = 0;
  for (const layer of [...doc.layers, ...doc.spec.layers]) {
    const match = /^(?:f-)?l(\d+)$/.exec(layer.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  const used = new Set([...doc.layers, ...doc.spec.layers].map((l) => l.id));
  let n = Math.max(max, used.size) + 1;
  while (used.has(`l${n}`)) n++;
  return `l${n}`;
}

function checkFields(layer) {
  if (typeof layer.name !== 'string' || layer.name.length > MAX_STRING) {
    throw new TypeError('El nombre de la capa debe ser un texto de hasta 200 caracteres.');
  }
  for (const key of ['visible', 'locked', 'mirror']) {
    if (typeof layer[key] !== 'boolean') throw new TypeError(`«${key}» debe ser verdadero o falso.`);
  }
  if (!MIRROR_MODES.includes(layer.mirrorMode)) {
    throw new TypeError('«mirrorMode» debe ser legible o espejo.');
  }
  if (!Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) {
    throw new TypeError('La opacidad debe estar entre 0 y 1.');
  }
  if (!BLEND_MODES.includes(layer.blend)) throw new TypeError('Modo de fusión no válido.');
}

function addLayer(doc, target, action) {
  const input = action.layer;
  if (input === null || typeof input !== 'object') throw new TypeError('addLayer: falta la capa.');
  if (!canAddLayer(doc)) throw new TypeError(LAYER_LIMIT_MESSAGE);
  const id = input.id ?? nextLayerId(doc);
  if (!ID_RE.test(id) || [...doc.layers, ...doc.spec.layers].some((l) => l.id === id)) {
    throw new TypeError('addLayer: id de capa no válido o repetido.');
  }
  const props = structuredClone(input.props);
  if (input.type === 'image' && props !== null && typeof props === 'object' && !Array.isArray(props)) {
    props.tint = normalizeTint(props.tint);
  }
  const layer = {
    id,
    type: input.type,
    name: input.name ?? LAYER_TYPE_NAMES.get(input.type) ?? 'Capa',
    visible: input.visible ?? true,
    locked: input.locked ?? false,
    opacity: input.opacity ?? 1,
    blend: input.blend ?? 'source-over',
    mirror: input.mirror ?? false,
    mirrorMode: normalizeMirrorMode(input.mirrorMode),
    props,
  };
  checkFields(layer);
  validateLayerProps(layer.type, layer.props, doc.assets);
  const list = listOf(doc, target).slice();
  const index = Number.isInteger(action.index) ? Math.min(Math.max(action.index, 0), list.length) : list.length;
  list.splice(index, 0, deepFreeze(layer));
  return { doc: withList(doc, target, list), selectedId: id };
}

function updateLayer(doc, target, action) {
  const list = listOf(doc, target);
  const index = list.findIndex((l) => l.id === action.id);
  if (index < 0 || action.patch === null || typeof action.patch !== 'object') return null;
  for (const key of Object.keys(action.patch)) {
    if (!PATCH_KEYS.has(key)) throw new TypeError(`updateLayer: no se puede cambiar «${key}».`);
  }
  const old = list[index];
  const layer = { ...old, ...action.patch };
  layer.mirrorMode = normalizeMirrorMode(layer.mirrorMode);
  // props se mezcla en un nivel: el parche solo trae lo que cambia.
  if (action.patch.props !== undefined) {
    layer.props = { ...old.props, ...structuredClone(action.patch.props) };
    if (layer.type === 'image' && layer.props !== null && typeof layer.props === 'object'
      && !Array.isArray(layer.props)) {
      layer.props = { ...layer.props, tint: normalizeTint(layer.props.tint) };
    }
  }
  checkFields(layer);
  if (action.patch.props !== undefined) validateLayerProps(layer.type, layer.props, doc.assets);
  const next = list.slice();
  next[index] = deepFreeze(layer);
  return { doc: withList(doc, target, next) };
}

function removeLayer(doc, target, action, selectedId) {
  const list = listOf(doc, target);
  const index = list.findIndex((l) => l.id === action.id);
  if (index < 0) return null;
  const next = list.slice();
  next.splice(index, 1);
  const neighbour = next[Math.max(index - 1, 0)];
  return {
    doc: withList(doc, target, next),
    selectedId: selectedId === action.id ? (neighbour?.id ?? null) : selectedId,
  };
}

function moveLayer(doc, target, action) {
  const list = listOf(doc, target);
  const from = list.findIndex((l) => l.id === action.id);
  if (from < 0 || !Number.isInteger(action.to)) return null;
  const to = Math.min(Math.max(action.to, 0), list.length - 1);
  if (to === from) return null;
  const next = list.slice();
  const [layer] = next.splice(from, 1);
  next.splice(to, 0, layer);
  return { doc: withList(doc, target, next) };
}

function duplicateLayer(doc, target, action) {
  const list = listOf(doc, target);
  const index = list.findIndex((l) => l.id === action.id);
  if (index < 0) return null;
  if (!canAddLayer(doc)) throw new TypeError(LAYER_LIMIT_MESSAGE);
  const id = nextLayerId(doc);
  const source = list[index];
  const copy = deepFreeze({ ...source, id, name: `${source.name} copia`.slice(0, MAX_STRING) });
  const next = list.slice();
  next.splice(index + 1, 0, copy);
  return { doc: withList(doc, target, next), selectedId: id };
}

/** Nuevo recurso {id, image, name, mime}. No crea un paso de deshacer: va unido a la capa que lo use. */
function addAsset(doc, action) {
  if (typeof action.id !== 'string' || !ID_RE.test(action.id) || doc.assets.has(action.id)) {
    throw new TypeError('addAsset: id de recurso no válido o repetido.');
  }
  if (doc.assets.size >= MAX_ASSETS) throw new TypeError(`No se admiten más de ${MAX_ASSETS} recursos.`);
  const assets = new Map(doc.assets);
  assets.set(action.id, makeAsset(action.image, action.name, action.mime));
  return makeDoc(doc, doc.layers, doc.spec.layers, assets);
}

export function createStore(initialDoc, { maxHistoryPixels = MAX_HISTORY_PIXELS } = {}) {
  let state = Object.freeze({ doc: importDoc(initialDoc), selectedId: null, target: 'paint', revision: 0 });
  let past = [];
  let future = [];
  let lastKey = null;
  const listeners = new Set();

  function setState(changes) {
    // Sin congelar: el compositor anota aquí los avisos (state.warnings).
    state = {
      doc: state.doc, selectedId: state.selectedId, target: state.target, ...changes, revision: state.revision + 1,
    };
    for (const fn of [...listeners]) {
      try {
        fn(state);
      } catch (e) {
        console.error(e);
      }
    }
    return state;
  }

  const snapshot = () => ({ doc: pruneAssets(state.doc), selectedId: state.selectedId, target: state.target });

  // Olvida los pasos más antiguos mientras sus imágenes pesen demasiado; siempre queda uno.
  function trimHistory() {
    const seen = new Set();
    let pixels = 0;
    for (let i = past.length - 1; i >= 0; i--) {
      for (const { image } of past[i].doc.assets.values()) {
        if (seen.has(image)) continue;
        seen.add(image);
        pixels += (image.width || 0) * (image.height || 0);
      }
      if (pixels > maxHistoryPixels && i < past.length - 1) {
        past.splice(0, i + 1);
        return;
      }
    }
  }

  function dispatch(action) {
    const target = action.target ?? state.target;
    if (target !== 'paint' && target !== 'spec') throw new TypeError('Destino no válido.');
    const { doc } = state;
    let result;
    switch (action.type) {
      case 'select':
        lastKey = null;
        return setState({ selectedId: action.id ?? null });
      case 'setTarget':
        lastKey = null;
        return setState({ target, selectedId: target === state.target ? state.selectedId : null });
      case 'load': {
        const loaded = importDoc(action.doc);
        past = [];
        future = [];
        lastKey = null;
        return setState({ doc: loaded, selectedId: null, target: 'paint' });
      }
      case 'addAsset':
        return setState({ doc: addAsset(doc, action) });
      case 'setCar':
        if (typeof action.car !== 'string' || !ID_RE.test(action.car)) throw new TypeError('Coche no válido.');
        if (action.car === doc.car) return state;
        result = { doc: makeDoc({ ...doc, car: action.car }, doc.layers, doc.spec.layers, doc.assets) };
        break;
      case 'addLayer':
        result = addLayer(doc, target, action);
        break;
      case 'updateLayer':
        result = updateLayer(doc, target, action);
        break;
      case 'removeLayer':
        result = removeLayer(doc, target, action, state.selectedId);
        break;
      case 'moveLayer':
        result = moveLayer(doc, target, action);
        break;
      case 'duplicateLayer':
        result = duplicateLayer(doc, target, action);
        break;
      default:
        throw new TypeError(`Acción desconocida: ${action.type}`);
    }
    if (result === null) return state; // el id no existe o no hay nada que mover

    const key = typeof action.coalesce === 'string' ? action.coalesce : null;
    if (key === null || key !== lastKey) {
      past.push(snapshot());
      if (past.length > MAX_HISTORY) past.shift();
      trimHistory();
    }
    lastKey = key;
    future = [];
    return setState({ ...result, doc: dropOrphans(doc, result.doc) });
  }

  function travel(from, to) {
    if (from.length === 0) return state;
    to.push(snapshot());
    lastKey = null;
    return setState(from.pop());
  }

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    undo: () => travel(past, future),
    redo: () => travel(future, past),
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}
