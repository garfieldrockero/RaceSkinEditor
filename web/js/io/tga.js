// TGA (Truevision 2.0): lectura y escritura.
// Imagen en memoria: { width, height, data: Uint8ClampedArray } RGBA, fila 0 arriba.
//
// Lectura: tipos 2 y 10 (color 24/32 bits) y 3 y 11 (gris 8 bits). Respeta el campo de ID, la paleta
// (se salta), y los bits de origen del descriptor. Todo se valida ANTES de reservar el lienzo.
// Escritura: tipo 2 sin comprimir, origen abajo a la izquierda, BGR(A).

import { IoError } from './errors.js';

const HEADER_SIZE = 18;
const MAX_TGA_SIDE = 65535; // límite del formato (campo de 16 bits)
const MAX_ENCODE_BYTES = 2 ** 31;

function toBytes(buffer) {
  if (buffer instanceof Uint8Array) return buffer;
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  throw new IoError('tga_input', 'El TGA no es un bloque de bytes válido.');
}

/**
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {{maxSide?: number}} [options]
 * @returns {{width: number, height: number, data: Uint8ClampedArray}}
 */
export function decodeTGA(buffer, { maxSide = 8192 } = {}) {
  const b = toBytes(buffer);
  if (b.length < HEADER_SIZE) {
    throw new IoError('tga_short', 'El TGA está incompleto: la cabecera mide menos de 18 bytes.');
  }
  const limit = Number.isInteger(maxSide) && maxSide >= 1 ? Math.min(maxSide, MAX_TGA_SIDE) : 8192;

  const idLength = b[0];
  const cmapType = b[1];
  const type = b[2];
  const cmapLength = b[5] | (b[6] << 8);
  const cmapDepth = b[7];
  const width = b[12] | (b[13] << 8);
  const height = b[14] | (b[15] << 8);
  const bpp = b[16];
  const desc = b[17];

  if (type !== 2 && type !== 3 && type !== 10 && type !== 11) {
    throw new IoError('tga_type', `Tipo de TGA no soportado (${type}). Solo se admite color o gris, sin paleta.`);
  }
  const gray = type === 3 || type === 11;
  const rle = type === 10 || type === 11;
  if (gray ? bpp !== 8 : bpp !== 24 && bpp !== 32) {
    throw new IoError('tga_bits', `Profundidad de TGA no soportada (${bpp} bits). Se admiten 24 y 32 bits, o 8 en gris.`);
  }
  if (cmapType !== 0 && cmapType !== 1) {
    throw new IoError('tga_type', 'El TGA tiene un campo de paleta no válido.');
  }
  if (width === 0 || height === 0) {
    throw new IoError('tga_size', 'El TGA tiene ancho o alto cero.');
  }
  if (width > limit || height > limit) {
    throw new IoError('tga_size', `El TGA mide ${width}x${height} y el máximo es ${limit}x${limit}.`);
  }

  const bytesPP = bpp >> 3;
  const pixels = width * height;
  const cmapBytes = cmapType === 1 ? cmapLength * ((cmapDepth + 7) >> 3) : 0;
  const dataStart = HEADER_SIZE + idLength + cmapBytes;
  if (dataStart > b.length) {
    throw new IoError('tga_truncated', 'El TGA está truncado: faltan el campo de ID o la paleta.');
  }
  const available = b.length - dataStart;
  if (!rle) {
    if (available < pixels * bytesPP) {
      throw new IoError('tga_truncated', 'El TGA está truncado: hay menos datos de píxeles de los que indica la cabecera.');
    }
  } else {
    // Cada paquete RLE aporta como mucho 128 píxeles y ocupa al menos 1 + bytesPP bytes.
    const minimum = Math.ceil(pixels / 128) * (1 + bytesPP);
    if (available < minimum) {
      throw new IoError('tga_truncated', 'El TGA está truncado: los datos comprimidos no pueden llenar la imagen.');
    }
  }

  const out = new Uint8ClampedArray(pixels * 4);
  const top = (desc & 0x20) !== 0;
  const right = (desc & 0x10) !== 0;
  const hasAlpha = bytesPP === 4 && (desc & 0x0f) !== 0;

  // i = posición del píxel en el flujo del fichero, p = desplazamiento de sus bytes.
  const put = (i, p) => {
    const row = (i / width) | 0;
    const col = i - row * width;
    const y = top ? row : height - 1 - row;
    const x = right ? width - 1 - col : col;
    const d = (y * width + x) * 4;
    if (gray) {
      const g = b[p];
      out[d] = g;
      out[d + 1] = g;
      out[d + 2] = g;
      out[d + 3] = 255;
    } else {
      out[d] = b[p + 2];
      out[d + 1] = b[p + 1];
      out[d + 2] = b[p];
      out[d + 3] = hasAlpha ? b[p + 3] : 255;
    }
  };

  if (!rle) {
    for (let i = 0; i < pixels; i++) put(i, dataStart + i * bytesPP);
  } else {
    const end = b.length;
    let p = dataStart;
    let i = 0;
    while (i < pixels) {
      if (p >= end) {
        throw new IoError('tga_truncated', 'El TGA está truncado: los datos RLE terminan antes de completar la imagen.');
      }
      const head = b[p++];
      const count = (head & 0x7f) + 1;
      if (count > pixels - i) {
        throw new IoError('tga_rle', 'El TGA tiene un paquete RLE que se sale del tamaño de la imagen.');
      }
      if (head & 0x80) {
        if (p + bytesPP > end) {
          throw new IoError('tga_truncated', 'El TGA está truncado dentro de un paquete RLE.');
        }
        for (let k = 0; k < count; k++) put(i++, p);
        p += bytesPP;
      } else {
        if (p + count * bytesPP > end) {
          throw new IoError('tga_truncated', 'El TGA está truncado dentro de un paquete RLE.');
        }
        for (let k = 0; k < count; k++) {
          put(i++, p);
          p += bytesPP;
        }
      }
    }
  }
  return { width, height, data: out };
}

/**
 * @param {{width: number, height: number, data: Uint8ClampedArray|Uint8Array}} image
 * @param {{alpha?: boolean}} [options] alpha=false: 24 bits; alpha=true: 32 bits.
 * @returns {Uint8Array}
 */
export function encodeTGA(image, { alpha = false } = {}) {
  if (image === null || typeof image !== 'object') {
    throw new IoError('tga_image', 'La imagen para exportar a TGA no es válida.');
  }
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_TGA_SIDE || height > MAX_TGA_SIDE) {
    throw new IoError('tga_size', 'Las dimensiones de la imagen no caben en un TGA.');
  }
  if (!(data instanceof Uint8ClampedArray || data instanceof Uint8Array) || data.length !== width * height * 4) {
    throw new IoError('tga_image', 'Los píxeles de la imagen no coinciden con sus dimensiones.');
  }
  const bytesPP = alpha ? 4 : 3;
  const total = HEADER_SIZE + width * height * bytesPP;
  if (total > MAX_ENCODE_BYTES) {
    throw new IoError('tga_size', 'La imagen es demasiado grande para exportarla a TGA.');
  }
  const out = new Uint8Array(total);
  out[2] = 2;
  out[12] = width & 0xff;
  out[13] = width >> 8;
  out[14] = height & 0xff;
  out[15] = height >> 8;
  out[16] = bytesPP * 8;
  out[17] = alpha ? 0x08 : 0x00;

  let o = HEADER_SIZE;
  for (let y = height - 1; y >= 0; y--) {
    let s = y * width * 4;
    for (let x = 0; x < width; x++) {
      out[o++] = data[s + 2];
      out[o++] = data[s + 1];
      out[o++] = data[s];
      if (alpha) out[o++] = data[s + 3];
      s += 4;
    }
  }
  return out;
}
