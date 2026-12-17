// Carga de la plantilla de un coche: manifest.json, mirror.json (opcional), parts.json (opcional),
// e imágenes, siempre desde rutas propias.

import { parseParts } from '../editor/parts.js';

const KEY_RE = /^[a-z0-9_-]{1,32}$/;
const FILE_RE = /^(patterns\/)?[a-z0-9_]+\.png$/;
const PATTERN_RE = /^patterns\/([0-9]{3})\.png$/;
const PATTERN_COLOR_KEY_RE = /^[0-9]{3}$/;
const PATTERN_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// Colores propios de algunos diseños: manifest.patternColors = { "024": ["#rrggbb", … ×3] }.
// Devuelve un Map de índice (número) a tres colores; las entradas no válidas se ignoran.
export function parsePatternColors(raw) {
  const colors = new Map();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return colors;
  for (const [key, value] of Object.entries(raw)) {
    if (!PATTERN_COLOR_KEY_RE.test(key)) continue;
    if (!Array.isArray(value) || value.length !== 3) continue;
    if (!value.every((color) => typeof color === 'string' && PATTERN_COLOR_RE.test(color))) continue;
    colors.set(Number(key), value.map((color) => color.toLowerCase()));
  }
  return colors;
}

// loadTemplate(key, { onImage(file), onError(file) })
//   -> { patterns: [n], patternColors: Map<n, [c1, c2, c3]>, mirror: { c, score } | null, parts,
//        fileOf(name), get(file), ensure(file) }
// get() es síncrono (lo que pide el compositor): devuelve la imagen o null y, si falta, la carga.
export async function loadTemplate(key, { onImage, onError }) {
  if (!KEY_RE.test(key)) throw new Error('Nombre de plantilla no válido.');
  const base = `templates/${key}/`;
  const response = await fetch(`${base}manifest.json`);
  if (!response.ok) throw new Error(`No se pudo leer la plantilla de «${key}».`);
  const manifest = await response.json();
  const files = new Map(Object.entries(manifest?.files ?? {}));
  const patternColors = parsePatternColors(manifest?.patternColors);
  const listed = Array.isArray(files.get('patterns')) ? files.get('patterns') : [];
  const patterns = [];
  for (const file of listed) {
    const match = typeof file === 'string' ? PATTERN_RE.exec(file) : null;
    if (match) patterns.push(Number(match[1]));
  }

  const loaded = new Map();
  const pending = new Map();

  function ensure(file) {
    if (typeof file !== 'string' || !FILE_RE.test(file)) {
      return Promise.reject(new Error('Fichero de plantilla no válido.'));
    }
    let promise = pending.get(file);
    if (!promise) {
      const image = new Image();
      image.src = base + file;
      promise = image.decode().then(
        () => {
          loaded.set(file, image);
          onImage(file);
          return image;
        },
        () => {
          // Se queda en `pending` rechazada: no se reintenta en cada render.
          onError(file);
          throw new Error(`No se pudo cargar «${file}» de la plantilla.`);
        });
      pending.set(file, promise);
    }
    return promise;
  }

  function get(file) {
    const image = loaded.get(file);
    if (image) return image;
    ensure(file).catch(() => {}); // el fallo ya se ha notificado con onError
    return null;
  }

  // Ruta de una capa de la plantilla ("wire", "specAlpha"...) o null si el PSD no la tiene.
  function fileOf(name) {
    const file = files.get(name);
    return typeof file === 'string' && FILE_RE.test(file) ? file : null;
  }

  return {
    patterns, patternColors, mirror: await loadMirror(base), parts: await loadParts(base), fileOf, get, ensure,
  };
}

// parts.json es opcional: sin él no hay enganche a pieza.
async function loadParts(base) {
  try {
    const response = await fetch(`${base}parts.json`);
    if (!response.ok) return null;
    return parseParts(await response.json());
  } catch (_e) {
    return null;
  }
}

// mirror.json es opcional: sin él no hay simetría.
async function loadMirror(base) {
  try {
    const response = await fetch(`${base}mirror.json`);
    if (!response.ok) return null;
    const data = await response.json();
    if (data?.axis !== 'y' || !Number.isFinite(data.c) || data.c <= 0 || data.c >= 8192) return null;
    return { c: data.c, score: Number(data.score) || 0 };
  } catch (_e) {
    return null;
  }
}
