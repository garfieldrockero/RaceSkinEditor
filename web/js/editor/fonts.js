// Carga diferida de las familias web de FONTS (las de web/fonts/ y css/fonts.css).
//
// El canvas no espera a las fuentes por sí solo: quien va a componer o exportar llama a
// requestTextFont/ensureDocFonts, que piden document.fonts.load con la familia y el peso, y vuelve a
// dibujar cuando termina. fontRevision cambia al asentarse cada carga para que el compositor tire sus
// cachés (texto con pegatina y capas de abajo).

import { WEB_FONT_IDS } from './layers.js';

const WEB_FAMILIES = new Set(WEB_FONT_IDS);
const entries = new Map(); // 'familia|peso' -> { promise, done }
let revision = 0;

function normalizeWeight(weight) {
  const value = Number(weight);
  return Number.isFinite(value) && value >= 1 && value <= 1000 ? Math.round(value) : 400;
}

function entryFor(fontId, weight) {
  if (typeof fontId !== 'string' || !WEB_FAMILIES.has(fontId)) return null;
  const w = normalizeWeight(weight);
  const key = `${fontId}|${w}`;
  let entry = entries.get(key);
  if (entry) return entry;
  const fonts = typeof document !== 'undefined' ? document.fonts : null;
  const load = fonts && typeof fonts.load === 'function'
    ? fonts.load(`${w} 64px "${fontId}"`)
    : Promise.resolve([]);
  const record = { promise: null, done: false };
  record.promise = Promise.resolve(load).then(
    (faces) => Array.isArray(faces) && faces.length > 0,
    () => false,
  ).then((ok) => {
    revision += 1;
    record.done = true;
    return ok;
  });
  entries.set(key, record);
  return record;
}

/** Revisión de las cargas de fuentes; sube cuando termina alguna (con éxito o sin él). */
export function fontRevision() {
  return revision;
}

/**
 * Devuelve la promesa de document.fonts.load de una familia web si aún no ha terminado, o null si
 * ya está cargada o si no es una de las familias web (las del sistema no necesitan carga previa).
 * Las llamadas repetidas devuelven la misma promesa.
 */
export function requestTextFont(fontId, weight) {
  const entry = entryFor(fontId, weight);
  if (!entry || entry.done) return null;
  return entry.promise;
}

/** Espera a que estén cargadas las fuentes web que usan las capas visibles de texto de `doc`. */
export async function ensureDocFonts(doc) {
  const pending = [];
  for (const list of [doc?.layers, doc?.spec?.layers]) {
    if (!Array.isArray(list)) continue;
    for (const layer of list) {
      if (!layer || !layer.visible || layer.type !== 'text') continue;
      const entry = entryFor(layer.props?.font, layer.props?.weight);
      if (entry) pending.push(entry.promise);
    }
  }
  if (pending.length) await Promise.all(pending);
}
