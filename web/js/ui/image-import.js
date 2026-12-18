// Lee las imágenes del usuario. Las dimensiones de un PNG o JPG se comprueban en la cabecera antes de
// decodificar. Los SVG se validan sin scripts, estilos ni URL externas y se dibujan igual que un PNG.

import { readFile } from '../io/files.js';
import { checkImageBytes, isBogusJpegMarker } from '../io/image-check.js';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 4096;
export const MAX_SVG_BYTES = 64 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BAD_FILE = 'El fichero no es un PNG ni un JPG válido.';
const BAD_SVG = 'El SVG no es válido o usa elementos o enlaces no permitidos.';
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line',
  'defs', 'clipPath', 'linearGradient', 'stop', 'use',
]);
const SVG_HREF_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const SVG_BAD_URL_RE = /(?:https?|data|javascript|file|ftp):|url\s*\(\s*['"]?(?!#)/i;
const SVG_RASTER_MIN = 512;
const SVG_RASTER_MAX = 1024;
const SVG_LENGTH_RE = /^\s*([0-9]*\.?[0-9]+)(?:px)?\s*$/i;
const SVG_FILE_RE = /\.svg$/i;

function badSvg() {
  return new Error(BAD_SVG);
}

function svgLength(value) {
  const match = typeof value === 'string' ? SVG_LENGTH_RE.exec(value) : null;
  const number = match ? Number(match[1]) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

function checkSvgHref(value) {
  if (typeof value !== 'string' || !SVG_HREF_RE.test(value.trim())) throw badSvg();
}

function checkSvgAttributes(element) {
  for (const attr of element.attributes) {
    const name = attr.name;
    const lower = name.toLowerCase();
    if (lower === 'style' || lower.startsWith('on')) throw badSvg();
    if (lower === 'xmlns') {
      if (attr.value !== SVG_NS) throw badSvg();
      continue;
    }
    if (lower === 'xmlns:xlink') {
      if (attr.value !== XLINK_NS) throw badSvg();
      continue;
    }
    if (name.includes(':')) {
      if (name === 'xlink:href') checkSvgHref(attr.value);
      else throw badSvg();
      continue;
    }
    if (lower === 'href') {
      checkSvgHref(attr.value);
      continue;
    }
    if (SVG_BAD_URL_RE.test(attr.value)) throw badSvg();
  }
}

function checkSvgTree(node) {
  for (const child of node.childNodes) {
    if (child.nodeType === 1) {
      if (child.namespaceURI !== SVG_NS || !SVG_ELEMENTS.has(child.localName)) throw badSvg();
      checkSvgAttributes(child);
      checkSvgTree(child);
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      if (child.nodeValue.trim() !== '') throw badSvg();
    } else if (child.nodeType === 7 || child.nodeType === 10) {
      throw badSvg();
    }
  }
}

function svgSize(root) {
  const viewBox = root.getAttribute('viewBox');
  if (viewBox !== null) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part)) || parts[2] <= 0 || parts[3] <= 0) {
      throw badSvg();
    }
    return { width: parts[2], height: parts[3] };
  }
  const width = svgLength(root.getAttribute('width'));
  const height = svgLength(root.getAttribute('height'));
  if (width === null || height === null) throw badSvg();
  return { width, height };
}

/**
 * Valida un SVG según el contrato de la librería de decals (solo elementos de dibujo, sin scripts,
 * estilos ni URL externas) y devuelve su tamaño en unidades del viewBox.
 * @param {string} text contenido del fichero
 * @returns {{width: number, height: number}}
 */
export function parseSvg(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SVG_BYTES) throw badSvg();
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(text)) throw badSvg();
  const withoutDecl = text.replace(/^\s*<\?xml(?![-\w])[^?]*\?>/, '');
  if (/<\?/.test(withoutDecl)) throw badSvg();
  let doc;
  try {
    doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  } catch (_e) {
    throw badSvg();
  }
  const root = doc?.documentElement;
  if (!root || root.localName === 'parsererror' || doc.getElementsByTagName('parsererror').length > 0) {
    throw badSvg();
  }
  if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') throw badSvg();
  checkSvgAttributes(root);
  checkSvgTree(root);
  return svgSize(root);
}

/** Tamaño en píxeles con que se dibuja un SVG: entre 512 y 1024 px de lado mayor, sin deformarlo. */
export function svgRasterSize(width, height) {
  const longest = Math.max(width, height);
  if (!Number.isFinite(longest) || longest <= 0) throw badSvg();
  const target = Math.min(SVG_RASTER_MAX, Math.max(SVG_RASTER_MIN, longest));
  const scale = target / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function rasterizeSvg(text, size) {
  const blob = new Blob([text], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(badSvg());
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext('2d').drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function readSvg(file) {
  const buffer = await readFile(file, MAX_SVG_BYTES);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer));
  } catch (_e) {
    throw badSvg();
  }
  const natural = parseSvg(text);
  return rasterizeSvg(text, svgRasterSize(natural.width, natural.height));
}

export function isSvgFile(file) {
  return Boolean(file) && (file.type === 'image/svg+xml' || SVG_FILE_RE.test(file.name ?? ''));
}

function pngInfo(view) {
  if (view.byteLength < 24 || !PNG_SIGNATURE.every((byte, i) => view.getUint8(i) === byte)) return null;
  if (view.getUint32(12) !== 0x49484452) return null; // IHDR
  return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegInfo(view) {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 9 < view.byteLength) {
    if (view.getUint8(p) !== 0xff) return null;
    const marker = view.getUint8(p + 1);
    if (isBogusJpegMarker(marker)) return null;
    if (marker === 0xff) { // relleno
      p += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { // sin longitud
      p += 2;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return { type: 'image/jpeg', height: view.getUint16(p + 5), width: view.getUint16(p + 7) };
    }
    p += 2 + view.getUint16(p + 2);
  }
  return null;
}

/**
 * Canvas con los píxeles de un TGA ya decodificado. El canvas premultiplica: donde el alfa es menor que 255
 * pierde el color. En el mapa «Acabado» el alfa de un TGA es la máscara especular (al exportar sale de la
 * plantilla) y una base de pintura se exporta sin alfa, así que en los dos casos se guarda el RGB con alfa 255.
 * Cambia `pixels.data`.
 * @param {{width: number, height: number, data: Uint8ClampedArray}} pixels
 * @param {{target: 'paint'|'spec', mode: 'layer'|'base'}} use
 */
export function tgaCanvas(pixels, { target, mode }) {
  const { data, width, height } = pixels;
  if (target === 'spec' || mode === 'base') {
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

// readImage(file) -> ImageBitmap (PNG/JPG) o canvas (SVG). Lanza con un mensaje en castellano.
export async function readImage(file) {
  if (isSvgFile(file)) return readSvg(file);
  const buffer = await readFile(file, MAX_IMAGE_BYTES);
  const view = new DataView(buffer);
  const info = pngInfo(view) ?? jpegInfo(view);
  if (!info) throw new Error(BAD_FILE);
  const { width, height, type } = info;
  if (width < 1 || height < 1 || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
    throw new Error(`La imagen mide ${width} × ${height} px y el máximo es ${MAX_IMAGE_SIDE} px por lado.`);
  }
  // Un fichero cortado se dibuja a medias sin avisar: se comprueba entero antes de decodificar.
  await checkImageBytes(new Uint8Array(buffer));
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buffer], { type }));
  } catch (cause) {
    throw new Error(BAD_FILE, { cause });
  }
  // Segunda barrera: lo decodificado tiene que ser lo que anunciaba la cabecera (o girado, por EXIF).
  const asHeader = (bitmap.width === width && bitmap.height === height)
    || (bitmap.width === height && bitmap.height === width);
  if (!asHeader || bitmap.width > MAX_IMAGE_SIDE || bitmap.height > MAX_IMAGE_SIDE) {
    bitmap.close();
    throw new Error(BAD_FILE);
  }
  return bitmap;
}
