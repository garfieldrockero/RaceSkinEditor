// Compone las capas visibles sobre un canvas 2D de size x size (textura del visor y origen del TGA).
//
// getTemplateImage(file) recibe la ruta tal como aparece en manifest.files ("spec_base.png",
// "patterns/005.png") y devuelve la imagen ya cargada, o null si todavía no está: la capa se salta con un
// aviso y quien cargue la imagen debe pedir otro render.
//
// mirrorAxis (opcional) es el eje y = c de la plantilla: las capas con `mirror` se dibujan además
// reflejadas (y' = 2c - y). Sin eje, `mirror` se ignora.
// mirrorMode decide la copia: 'legible' (por defecto) hace que en `text` e `image` la copia ocupe la caja
// reflejada con el contenido volteado sobre su propio eje horizontal, así que no sale en espejo (con rotation 0
// queda girada 180°, como en las plantillas oficiales; con rotation r, 180 - r). 'espejo' dibuja el reflejo
// puro de todo el contenido, sin ese giro extra: simétrico como en un espejo.

import { BLEND_MODES, normalizeTint } from '../io/project.js';
import { FONT_CSS, SPEC_BASE_FILE, patternFile, validateLayerProps } from './layers.js';

const BLEND_SET = new Set(BLEND_MODES);
const RECOLORED_CACHE = 4; // cada entrada de 2048x2048 son 16 MiB
const SOURCE_CACHE = 2;
const TINTED_CACHE = 4; // siluetas teñidas de capas de imagen, por imagen, tamaño y color
const DEG = Math.PI / 180;

function parseColor(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/**
 * Recolorea en el propio array los píxeles RGBA de una máscara de patrón. La parte gris de cada píxel
 * (min de R, G, B: logos y sombras) se conserva; el resto se reparte entre c1 (R), c2 (G) y c3 (B),
 * normalizando si las tres partes suman más de 255. El alfa no cambia.
 * Con colors = rojo, verde y azul puros el resultado es la máscara original.
 * @param {Uint8ClampedArray} data
 * @param {string[]} colors tres colores #rrggbb
 */
export function recolorPixels(data, colors) {
  const [c1, c2, c3] = colors.map(parseColor);
  for (let i = 0; i < data.length; i += 4) {
    const grey = Math.min(data[i], data[i + 1], data[i + 2]);
    const r = data[i] - grey;
    const g = data[i + 1] - grey;
    const b = data[i + 2] - grey;
    const sum = r + g + b;
    if (sum === 0) continue;
    // Peso total de color que cabe junto al gris sin pasarse.
    const div = sum > 255 ? sum : 255;
    data[i] = grey + (c1[0] * r + c2[0] * g + c3[0] * b) / div;
    data[i + 1] = grey + (c1[1] * r + c2[1] * g + c3[1] * b) / div;
    data[i + 2] = grey + (c1[2] * r + c2[2] * g + c3[2] * b) / div;
  }
}

function newCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

export function createCompositor({ size, getTemplateImage, mirrorAxis = null }) {
  if (!Number.isInteger(size) || size < 1 || size > 4096) throw new TypeError('Tamaño de lienzo no válido.');
  const canvas = newCanvas(size);
  const ctx = canvas.getContext('2d');
  let version = 0;
  let scratch = null; // para capas que necesitan varios trazos
  let mirrored = null; // capa y reflejo juntos, cuando hay opacidad o fusión
  const sources = []; // { image, data: ImageData }
  const recolored = []; // { image, key, canvas }
  const tinted = []; // { image, key, canvas }
  // Composición de las primeras capas, las que no cambiaron entre los dos últimos renders.
  let below = null; // { canvas, parts, warnings }
  let lastParts = [];

  function templateImage(file) {
    const image = getTemplateImage?.(file);
    if (!image) throw new Error(`Falta la imagen de la plantilla «${file}».`);
    return image;
  }

  function sourcePixels(image) {
    let entry = sources.find((e) => e.image === image);
    if (!entry) {
      const tmp = newCanvas(size);
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.drawImage(image, 0, 0, size, size);
      entry = { image, data: tctx.getImageData(0, 0, size, size) };
      sources.unshift(entry);
      sources.length = Math.min(sources.length, SOURCE_CACHE);
    }
    return entry.data;
  }

  function recoloredPattern(image, colors) {
    const key = colors.join(',').toLowerCase();
    const at = recolored.findIndex((e) => e.image === image && e.key === key);
    if (at >= 0) {
      const [hit] = recolored.splice(at, 1);
      recolored.unshift(hit);
      return hit.canvas;
    }
    const source = sourcePixels(image);
    const pixels = new ImageData(new Uint8ClampedArray(source.data), size, size);
    recolorPixels(pixels.data, colors);
    const out = recolored.length >= RECOLORED_CACHE ? recolored.pop().canvas : newCanvas(size);
    out.getContext('2d').putImageData(pixels, 0, 0);
    recolored.unshift({ image, key, canvas: out });
    return out;
  }

  // Silueta de la imagen con el color de tinte y su transparencia original, en un canvas del tamaño
  // de la caja (acotado al lienzo). El alfa se conserva con 'source-in'.
  function tintedImage(image, width, height, color) {
    const cw = Math.max(1, Math.min(Math.ceil(width), size));
    const ch = Math.max(1, Math.min(Math.ceil(height), size));
    const key = `${cw}x${ch}:${color.toLowerCase()}`;
    const at = tinted.findIndex((entry) => entry.image === image && entry.key === key);
    if (at >= 0) {
      const [hit] = tinted.splice(at, 1);
      tinted.unshift(hit);
      return hit.canvas;
    }
    const tmp = tinted.length >= TINTED_CACHE ? tinted.pop().canvas : newCanvas(1);
    if (tmp.width !== cw) tmp.width = cw;
    if (tmp.height !== ch) tmp.height = ch;
    const t = tmp.getContext('2d');
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalAlpha = 1;
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, cw, ch);
    t.drawImage(image, 0, 0, cw, ch);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = color;
    t.fillRect(0, 0, cw, ch);
    tinted.unshift({ image, key, canvas: tmp });
    return tmp;
  }

  function asset(doc, id) {
    const image = doc.assets.get(id)?.image;
    if (!image) throw new Error(`Falta el recurso «${id}».`);
    return image;
  }

  function rotateAbout(c, x, y, degrees) {
    c.translate(x, y);
    c.rotate(degrees * DEG);
    c.translate(-x, -y);
  }

  function drawStripes(props) {
    scratch ??= newCanvas(size);
    const s = scratch.getContext('2d');
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, size, size);
    const half = size / 2;
    const reach = half * Math.SQRT2;
    const period = props.width + props.gap;
    const start = props.offset - half; // posición de la franja 0 respecto al centro
    const first = Math.floor((-reach - start - props.width) / period);
    const last = Math.ceil((reach - start) / period);
    s.translate(half, half);
    s.rotate(props.angle * DEG);
    const count = props.colors.length;
    for (let c = 0; c < count; c++) {
      s.beginPath();
      for (let k = first + mod(c - first, count); k <= last; k += count) {
        s.rect(start + k * period, -reach, props.width, reach * 2);
      }
      s.fillStyle = props.colors[c];
      s.fill();
    }
    return scratch;
  }

  // Voltea lo que se dibuje después respecto a (cx, cy), en los ejes locales del contexto actual.
  function flipAbout(c, cx, cy, sx, sy) {
    if (sx === 1 && sy === 1) return;
    c.translate(cx, cy);
    c.scale(sx, sy);
    c.translate(-cx, -cy);
  }

  // `unmirror`: es la copia de un texto o una imagen en modo 'legible', y hay que deshacer el espejo del contenido.
  const painters = new Map([
    ['fill', (ctx, p) => {
      ctx.fillStyle = p.color;
      ctx.fillRect(0, 0, size, size);
    }],
    ['rect', (ctx, p) => {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      rotateAbout(ctx, cx, cy, p.rotation);
      flipAbout(ctx, cx, cy, p.flipX === true ? -1 : 1, p.flipY === true ? -1 : 1);
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.w, p.h, Math.min(p.radius, p.w / 2, p.h / 2));
      ctx.fillStyle = p.color;
      ctx.fill();
    }],
    ['ellipse', (ctx, p) => {
      rotateAbout(ctx, p.cx, p.cy, p.rotation);
      flipAbout(ctx, p.cx, p.cy, p.flipX === true ? -1 : 1, p.flipY === true ? -1 : 1);
      ctx.beginPath();
      ctx.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }],
    ['stripes', (ctx, p) => {
      ctx.drawImage(drawStripes(p), 0, 0);
    }],
    ['gradient', (ctx, p) => {
      const half = size / 2;
      flipAbout(ctx, half, half, p.flipX === true ? -1 : 1, p.flipY === true ? -1 : 1);
      const gradient = ctx.createLinearGradient(p.x0, p.y0, p.x1, p.y1);
      for (const stop of p.stops) gradient.addColorStop(stop.offset, stop.color);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }],
    ['text', (ctx, p, _doc, unmirror) => {
      rotateAbout(ctx, p.x, p.y, p.rotation);
      ctx.font = `${p.weight} ${p.size}px ${FONT_CSS.get(p.font)}`;
      ctx.textAlign = p.align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p.color;
      const sx = (p.flipX === true ? -1 : 1) * (unmirror ? -1 : 1);
      const sy = p.flipY === true ? -1 : 1;
      if (sx !== 1 || sy !== 1) {
        // Sobre el centro de la tinta, no sobre el anclaje: con align left o right no coinciden.
        const m = ctx.measureText(p.text);
        flipAbout(ctx,
          p.x + (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2,
          p.y + (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2,
          sx, sy);
      }
      ctx.fillText(p.text, p.x, p.y);
    }],
    ['image', (ctx, p, doc, unmirror) => {
      const image = asset(doc, p.asset);
      const x = p.x ?? 0;
      const y = p.y ?? 0;
      const w = p.w ?? image.width;
      const h = p.h ?? image.height;
      const cx = x + w / 2;
      const cy = y + h / 2;
      rotateAbout(ctx, cx, cy, p.rotation ?? 0);
      const sx = (p.flipX === true ? -1 : 1) * (unmirror ? -1 : 1);
      const sy = p.flipY === true ? -1 : 1;
      flipAbout(ctx, cx, cy, sx, sy);
      const tint = normalizeTint(p.tint);
      const source = tint === null ? image : tintedImage(image, w, h, tint);
      ctx.drawImage(source, x, y, w, h);
    }],
    ['pattern', (ctx, p, doc) => {
      const image = typeof p.asset === 'string' ? asset(doc, p.asset) : templateImage(patternFile(p.index));
      ctx.drawImage(recoloredPattern(image, p.colors), 0, 0);
    }],
    ['raster', (ctx, p, doc) => {
      ctx.drawImage(asset(doc, p.asset), 0, 0, size, size);
    }],
  ]);

  // Dibuja la capa en `context` y, si hay eje, también su reflejo.
  function paint(context, layer, doc, axis) {
    const painter = painters.get(layer.type);
    const legible = layer.mirrorMode !== 'espejo';
    for (const reflect of axis === null ? [false] : [false, true]) {
      context.save();
      // Un pintor puede lanzar (falta una imagen): el estado del lienzo se recupera siempre.
      try {
        if (reflect) context.transform(1, 0, 0, -1, 0, 2 * axis);
        painter(context, layer.props, doc, reflect && legible);
      } finally {
        context.restore();
      }
    }
  }

  function drawLayer(layer, doc) {
    if (!Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) {
      throw new Error('Opacidad no válida.');
    }
    if (!BLEND_SET.has(layer.blend)) throw new Error('Modo de fusión no válido.');
    validateLayerProps(layer.type, layer.props, doc.assets);
    const axis = layer.mirror && Number.isFinite(mirrorAxis) ? mirrorAxis : null;
    ctx.save();
    try {
      if (axis !== null && (layer.opacity < 1 || layer.blend !== 'source-over')) {
        // Capa y reflejo se juntan antes, para no aplicar dos veces la opacidad donde se solapan.
        mirrored ??= newCanvas(size);
        const m = mirrored.getContext('2d');
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.clearRect(0, 0, size, size);
        paint(m, layer, doc, axis);
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend;
        ctx.drawImage(mirrored, 0, 0);
      } else {
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend;
        paint(ctx, layer, doc, axis);
      }
    } finally {
      ctx.restore();
    }
  }

  /** Imagen externa de la que depende una capa: si cambia, hay que redibujarla. */
  function dependency(layer, doc) {
    try {
      if (layer.type === 'pattern') {
        if (typeof layer.props.asset === 'string') return doc.assets.get(layer.props.asset)?.image ?? null;
        return getTemplateImage?.(patternFile(layer.props.index)) ?? null;
      }
      return doc.assets.get(layer.props.asset)?.image ?? null;
    } catch (_e) {
      return null; // capa mal formada: drawLayer dará el aviso
    }
  }

  function commonPrefix(a, b) {
    let n = 0;
    while (n < a.length && n < b.length && a[n][0] === b[n][0] && a[n][1] === b[n][1]) n++;
    return n;
  }

  function copyInto(context, source) {
    context.save();
    context.globalCompositeOperation = 'copy';
    context.drawImage(source, 0, 0);
    context.restore();
  }

  /**
   * Dibuja `target` (por defecto state.target). Devuelve los avisos [{ id, message }] de las capas
   * saltadas y los deja también en state.warnings (id null: problema de la plantilla o del documento).
   *
   * Lo que no cambia se reutiliza comparando identidades: capa, recurso e imagen de plantilla. Quien
   * modifique una imagen ya usada (pinceladas) debe darle un id de recurso nuevo.
   */
  function render(state, target = state?.target) {
    const warnings = [];
    const warn = (id, error) => warnings.push({ id, message: error?.message ?? String(error) });
    const doc = state?.doc;
    const layers = target === 'spec' ? doc?.spec?.layers : doc?.layers;
    const visible = Array.isArray(layers) ? layers.filter((layer) => layer?.visible) : [];

    // parts[0] es el fondo; parts[i + 1], la capa visible i.
    const base = target === 'spec' ? (getTemplateImage?.(SPEC_BASE_FILE) ?? null) : null;
    const parts = [[target, base], ...visible.map((layer) => [layer, dependency(layer, doc)])];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let done = 0; // partes ya presentes en el lienzo
    if (below && commonPrefix(below.parts, parts) === below.parts.length) {
      copyInto(ctx, below.canvas);
      done = below.parts.length;
      warnings.push(...below.warnings);
    } else {
      ctx.clearRect(0, 0, size, size);
    }
    const stable = commonPrefix(lastParts, parts);

    for (let i = done; i < parts.length; i++) {
      if (i === 0) {
        if (target === 'spec') {
          try {
            ctx.drawImage(templateImage(SPEC_BASE_FILE), 0, 0, size, size);
          } catch (e) {
            warn(null, e);
          }
        }
      } else {
        const layer = visible[i - 1];
        try {
          drawLayer(layer, doc);
        } catch (e) {
          warn(layer.id ?? null, e);
        }
      }
      // Guardar una sola capa no ahorra nada: a partir de dos partes.
      if (i + 1 === stable && stable >= 2) {
        const snapshot = below?.canvas ?? newCanvas(size);
        copyInto(snapshot.getContext('2d'), canvas);
        below = { canvas: snapshot, parts: parts.slice(0, stable), warnings: warnings.slice() };
      }
    }
    lastParts = parts;

    if (!Array.isArray(layers)) warn(null, new Error('El documento no tiene capas.'));
    version++;
    if (state && !Object.isFrozen(state)) state.warnings = warnings;
    return warnings;
  }

  return {
    canvas,
    render,
    get version() {
      return version;
    },
  };
}
