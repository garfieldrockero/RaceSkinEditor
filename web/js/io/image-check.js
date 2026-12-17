// Comprueba que un PNG o JPG está entero antes de decodificarlo: el navegador dibuja sin avisar lo que
// llega de un fichero cortado. El IDAT de un PNG se descomprime en streaming solo para contar sus bytes:
// no se guarda nada.

import { IoError } from './errors.js';
import { crc32 } from './zip.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = 0x49484452;
const IDAT = 0x49444154;
const IEND = 0x49454e44;

function damaged() {
  return new IoError('image_damaged', 'La imagen está incompleta o dañada.');
}

// Muestras por píxel y profundidades válidas de cada tipo de color.
const COLOR_TYPES = new Map([
  [0, [1, [1, 2, 4, 8, 16]]],
  [2, [3, [8, 16]]],
  [3, [1, [1, 2, 4, 8]]],
  [4, [2, [8, 16]]],
  [6, [4, [8, 16]]],
]);
// Pasadas de Adam7: [x inicial, y inicial, paso en x, paso en y].
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
// El descompresor saca de una vez todo lo que da cada trozo de entrada, y deflate expande como mucho unas
// 1032 veces: con trozos pequeños, una bomba se corta tras pocos MiB.
const INFLATE_CHUNK = 4096;

// Bytes que deben salir del IDAT: cada fila es un byte de filtro más sus píxeles.
function rawSize(view, ihdr) {
  const width = view.getUint32(ihdr);
  const height = view.getUint32(ihdr + 4);
  const depth = view.getUint8(ihdr + 8);
  const color = COLOR_TYPES.get(view.getUint8(ihdr + 9));
  const interlace = view.getUint8(ihdr + 12);
  if (!width || !height || !color || !color[1].includes(depth) || view.getUint8(ihdr + 10) !== 0
    || view.getUint8(ihdr + 11) !== 0 || interlace > 1) throw damaged();
  let total = 0;
  for (const [x, y, dx, dy] of interlace ? ADAM7 : [[0, 0, 1, 1]]) {
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    if (columns > 0 && rows > 0) total += rows * (1 + Math.ceil((columns * color[0] * depth) / 8));
  }
  return total;
}

// Descomprime los IDAT (un solo flujo zlib) contando bytes, y para en cuanto pasan de `expected`.
async function checkInflatedSize(parts, expected) {
  let part = 0;
  let offset = 0;
  const source = new ReadableStream({
    pull(controller) {
      while (part < parts.length && offset >= parts[part].length) {
        part += 1;
        offset = 0;
      }
      if (part === parts.length) {
        controller.close();
        return;
      }
      controller.enqueue(parts[part].slice(offset, offset + INFLATE_CHUNK));
      offset += INFLATE_CHUNK;
    },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate')).getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > expected) {
        reader.cancel().catch(() => {});
        throw damaged();
      }
    }
  } catch (_e) {
    throw damaged();
  }
  if (total !== expected) throw damaged();
}

// Cada bloque: longitud (4), tipo (4), datos y CRC (4) del tipo más los datos.
async function checkPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = PNG_SIGNATURE.length;
  let first = true;
  const data = [];
  let expected = 0;
  while (p + 12 <= bytes.length) {
    const length = view.getUint32(p);
    if (length > bytes.length - p - 12) throw damaged();
    const type = view.getUint32(p + 4);
    if (first && (type !== IHDR || length !== 13)) throw damaged();
    if (first) expected = rawSize(view, p + 8);
    first = false;
    if (crc32(bytes.subarray(p + 4, p + 8 + length)) !== view.getUint32(p + 8 + length)) throw damaged();
    if (type === IDAT) data.push(bytes.subarray(p + 8, p + 8 + length));
    if (type === IEND) {
      if (!data.length) throw damaged();
      await checkInflatedSize(data, expected);
      return;
    }
    p += 12 + length;
  }
  throw damaged();
}

/**
 * Marcadores que no pueden ir en la cabecera de un JPEG (0x00 y 0x02-0xBF). No llevan longitud: libjpeg los
 * trata como basura y sigue buscando, así que saltar un «segmento» tras ellos escondería otra imagen.
 */
export function isBogusJpegMarker(marker) {
  return marker === 0x00 || (marker >= 0x02 && marker <= 0xbf);
}

// Se recorren los segmentos hasta el primer SOS (así no cuenta la miniatura que pueda ir en EXIF) y el
// fin de imagen (FF D9) tiene que aparecer después.
function checkJpeg(bytes) {
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) throw damaged();
    const marker = bytes[p + 1];
    if (isBogusJpegMarker(marker)) throw damaged();
    if (marker === 0xff) { // relleno
      p += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { // sin longitud
      p += 2;
      continue;
    }
    if (marker === 0xd9) throw damaged(); // fin sin datos de imagen
    const length = (bytes[p + 2] << 8) | bytes[p + 3];
    if (length < 2 || p + 2 + length > bytes.length) throw damaged();
    p += 2 + length;
    if (marker === 0xda) {
      for (let i = bytes.indexOf(0xff, p); i >= 0 && i + 1 < bytes.length; i = bytes.indexOf(0xff, i + 1)) {
        if (bytes[i + 1] === 0xd9) return;
      }
      throw damaged();
    }
  }
  throw damaged();
}

/**
 * @param {Uint8Array} bytes fichero completo
 * @returns {Promise<'image/png'|'image/jpeg'>}
 * Rechaza con IoError('image_type') si no es PNG ni JPG, e IoError('image_damaged') si está cortado o roto.
 */
export async function checkImageBytes(bytes) {
  if (bytes instanceof Uint8Array) {
    if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
      await checkPng(bytes);
      return 'image/png';
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      checkJpeg(bytes);
      return 'image/jpeg';
    }
  }
  throw new IoError('image_type', 'El fichero no es un PNG ni un JPG válido.');
}
