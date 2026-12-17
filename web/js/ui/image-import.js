// Lee las imágenes del usuario. Las dimensiones de un PNG o JPG se comprueban en la cabecera antes de
// decodificar.

import { readFile } from '../io/files.js';
import { checkImageBytes, isBogusJpegMarker } from '../io/image-check.js';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 4096;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BAD_FILE = 'El fichero no es un PNG ni un JPG válido.';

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

// readImage(file) -> ImageBitmap. Lanza con un mensaje en castellano.
export async function readImage(file) {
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
