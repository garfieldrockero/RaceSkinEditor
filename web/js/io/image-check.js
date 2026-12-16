// Comprueba que un PNG o JPG está entero antes de decodificarlo: el navegador dibuja sin avisar lo que
// llega de un fichero cortado. No reserva memoria ni descomprime nada.

import { IoError } from './errors.js';
import { crc32 } from './zip.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = 0x49484452;
const IDAT = 0x49444154;
const IEND = 0x49454e44;

function damaged() {
  return new IoError('image_damaged', 'La imagen está incompleta o dañada.');
}

// Cada bloque: longitud (4), tipo (4), datos y CRC (4) del tipo más los datos.
function checkPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = PNG_SIGNATURE.length;
  let first = true;
  let hasData = false;
  while (p + 12 <= bytes.length) {
    const length = view.getUint32(p);
    if (length > bytes.length - p - 12) throw damaged();
    const type = view.getUint32(p + 4);
    if (first && (type !== IHDR || length !== 13)) throw damaged();
    first = false;
    if (crc32(bytes.subarray(p + 4, p + 8 + length)) !== view.getUint32(p + 8 + length)) throw damaged();
    if (type === IDAT) hasData = true;
    if (type === IEND) {
      if (!hasData) throw damaged();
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
 * @returns {'image/png'|'image/jpeg'}
 * Lanza IoError('image_type') si no es PNG ni JPG, e IoError('image_damaged') si está cortado o roto.
 */
export function checkImageBytes(bytes) {
  if (bytes instanceof Uint8Array) {
    if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
      checkPng(bytes);
      return 'image/png';
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      checkJpeg(bytes);
      return 'image/jpeg';
    }
  }
  throw new IoError('image_type', 'El fichero no es un PNG ni un JPG válido.');
}
