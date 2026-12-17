// Lee un diseño propio del usuario (PNG o JPEG), lo valida antes de decodificarlo, lo ajusta a un
// cuadrado de `size × size` y decide si es un patrón recoloreable (mezclas de rojo, verde y azul puros
// con gris) o una imagen fija.
//
// Todo fichero importado es hostil: primero se comprueba el tamaño, luego la cabecera (tipo y
// dimensiones) y solo al final se decodifica y se comprueba entero con checkImageBytes.

import { IoError } from './errors.js';
import { checkImageBytes, isBogusJpegMarker } from './image-check.js';
import { readFile } from './files.js';

export const MAX_DESIGN_BYTES = 32 * 1024 * 1024;
export const MAX_DESIGN_SIDE = 4096;
export const DESIGN_COLOR_STEP = 24;
export const RECOLOR_MIN_OPAQUE = 0.97;
export const RECOLOR_MIN_SHARE = 0.10;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BAD_FILE = 'El fichero no es un PNG ni un JPG válido.';
const SQUARE_MESSAGE = 'El diseño tiene que ser cuadrado, como la plantilla (por ejemplo 2048 × 2048).';
const ENCODE_MESSAGE = 'No se pudo convertir el diseño a PNG.';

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

function designName(file) {
  const raw = typeof file?.name === 'string' ? file.name : '';
  const cleaned = raw.replace(/[\u0000-\u001f\u007f\\/]/g, '_').trim().slice(0, 80);
  return cleaned === '' ? 'Diseño propio' : cleaned;
}

// Clasifica los píxeles RGBA ya dibujados en el lienzo:
// - 'recolor' si al menos el 97 % de los píxeles opacos (alfa >= 128) son válidos: grises exactos
//   (R=G=B, como el fondo y las líneas de la plantilla) o mezclas de rojo, verde y azul puros con
//   gris, donde tras restar grey = min(R,G,B), uno o dos restos superan 24 (un borde entre dos
//   colores puros también vale); y al menos el 10 % de todos los píxeles tienen peso de color.
// - 'fixed' en cualquier otro caso.
// Devuelve también `share`, la fracción de píxeles con peso de color.
function classifyPixels(data) {
  const total = data.length / 4;
  let opaque = 0;
  let conforming = 0;
  let colored = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    const grey = Math.min(r, g, b);
    const rr = r - grey;
    const rg = g - grey;
    const rb = b - grey;
    let active = 0;
    if (rr > DESIGN_COLOR_STEP) active += 1;
    if (rg > DESIGN_COLOR_STEP) active += 1;
    if (rb > DESIGN_COLOR_STEP) active += 1;
    const neutral = r === g && g === b;
    if (a >= 128) {
      opaque += 1;
      if (neutral || active === 1 || active === 2) conforming += 1;
    }
    if (rr + rg + rb > 0) colored += 1;
  }
  const share = total > 0 ? colored / total : 0;
  const opaqueShare = opaque > 0 ? conforming / opaque : 0;
  const kind = opaque > 0 && opaqueShare >= RECOLOR_MIN_OPAQUE && share >= RECOLOR_MIN_SHARE
    ? 'recolor'
    : 'fixed';
  return { kind, share };
}

function canvasToPngBlob(canvas) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: 'image/png' });
  }
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new IoError('design_encode', ENCODE_MESSAGE));
      }, 'image/png');
    } catch (_cause) {
      reject(new IoError('design_encode', ENCODE_MESSAGE));
    }
  });
}

/**
 * Lee un diseño propio (PNG o JPEG), lo valida, lo escala a `size × size` y lo devuelve como PNG.
 * @param {File|Blob} file fichero elegido por la persona
 * @param {number} size lado de la plantilla (cuadrado)
 * @returns {Promise<{ name: string, kind: 'recolor'|'fixed', blob: Blob, share: number }>}
 */
export async function readCustomDesign(file, size) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_DESIGN_SIDE) {
    throw new IoError('design_size', `El tamaño del diseño debe ser un entero entre 1 y ${MAX_DESIGN_SIDE}.`);
  }
  const buffer = await readFile(file, MAX_DESIGN_BYTES);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  // Las dimensiones se leen de la cabecera antes de decodificar ni comprobar el flujo entero.
  const info = pngInfo(view) ?? jpegInfo(view);
  if (!info) {
    await checkImageBytes(bytes);
    throw new IoError('image_type', BAD_FILE);
  }
  const { width, height, type } = info;
  if (width < 1 || height < 1 || width > MAX_DESIGN_SIDE || height > MAX_DESIGN_SIDE) {
    throw new IoError(
      'design_size',
      `La imagen mide ${width} × ${height} px y el máximo es ${MAX_DESIGN_SIDE} px por lado.`,
    );
  }
  if (width !== height) {
    throw new IoError('design_not_square', SQUARE_MESSAGE);
  }
  await checkImageBytes(bytes);

  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([buffer], { type }));
  } catch (_cause) {
    throw new IoError('image_damaged', BAD_FILE);
  }
  let canvas;
  let ctx;
  try {
    const asHeader = (bitmap.width === width && bitmap.height === height)
      || (bitmap.width === height && bitmap.height === width);
    if (!asHeader || bitmap.width < 1 || bitmap.height < 1
      || bitmap.width > MAX_DESIGN_SIDE || bitmap.height > MAX_DESIGN_SIDE) {
      throw new IoError('image_damaged', BAD_FILE);
    }
    if (bitmap.width !== bitmap.height) {
      throw new IoError('design_not_square', SQUARE_MESSAGE);
    }
    canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new IoError('design_canvas', 'No se pudo preparar el lienzo del diseño.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, size, size);
  } catch (cause) {
    if (cause instanceof IoError) throw cause;
    throw new IoError('image_damaged', BAD_FILE);
  } finally {
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
  }

  let pixels;
  try {
    pixels = ctx.getImageData(0, 0, size, size);
  } catch (_cause) {
    throw new IoError('design_canvas', 'No se pudo leer el lienzo del diseño.');
  }
  const { kind, share } = classifyPixels(pixels.data);
  const blob = await canvasToPngBlob(canvas);
  if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size < 1) {
    throw new IoError('design_encode', ENCODE_MESSAGE);
  }
  return { name: designName(file), kind, blob, share };
}
