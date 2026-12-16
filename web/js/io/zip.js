// ZIP: escritura «store» con CRC-32 y lectura (store y deflate) con defensas contra bombas ZIP.
// Sin ZIP64, sin cifrado, sin varios discos.

import { IoError } from './errors.js';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_ENTRIES_FORMAT = 0xffff;
const MAX_U32 = 0xffffffff;
const MAX_NAME_CHARS = 1024;

const DEFAULT_LIMITS = Object.freeze({
  maxEntries: 1000,
  maxEntryBytes: 512 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
});

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE). `crc` permite encadenar trozos: crc32(b, crc32(a)) == crc32(a+b). */
export function crc32(bytes, crc = 0) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Devuelve un texto con el problema del nombre, o null si es seguro.
 * Rechaza vacío, absolutos, `\`, `..`, `.`, segmentos vacíos, unidades tipo `C:` y caracteres de control.
 */
export function entryNameProblem(name) {
  if (typeof name !== 'string' || name.length === 0) return 'el nombre está vacío';
  if (name.length > MAX_NAME_CHARS) return 'el nombre es demasiado largo';
  if (name.includes('\\')) return 'contiene una barra invertida';
  if (name.startsWith('/')) return 'es una ruta absoluta';
  if (/^[A-Za-z]:/.test(name)) return 'empieza por una unidad de disco';
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'contiene caracteres de control';
  for (const segment of name.split('/')) {
    if (segment === '') return 'tiene un segmento vacío';
    if (segment === '.' || segment === '..') return 'sale de su carpeta (. o ..)';
  }
  return null;
}

function dosDateTime(date) {
  let d = date;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) d = new Date(1980, 0, 1);
  let year = d.getFullYear();
  if (year < 1980) d = new Date(1980, 0, 1);
  year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const day = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time: time & 0xffff, day: day & 0xffff };
}

/**
 * @param {Array<{name: string, data: Uint8Array, date?: Date}>} entries
 * @returns {Uint8Array}
 */
export function encodeZip(entries) {
  if (!Array.isArray(entries)) throw new IoError('zip_encode', 'La lista de entradas del ZIP no es válida.');
  if (entries.length > MAX_ENTRIES_FORMAT) {
    throw new IoError('zip_limit', 'El ZIP no admite más de 65535 entradas.');
  }
  const encoder = new TextEncoder();
  const now = new Date();
  const seen = new Set();
  const prepared = [];
  let total = 22;
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') {
      throw new IoError('zip_encode', 'Una entrada del ZIP no es válida.');
    }
    const problem = entryNameProblem(entry.name);
    if (problem !== null) {
      throw new IoError('zip_name', `Nombre de entrada no válido (${problem}).`);
    }
    if (seen.has(entry.name)) {
      throw new IoError('zip_duplicate', 'Hay dos entradas con el mismo nombre en el ZIP.');
    }
    seen.add(entry.name);
    if (!(entry.data instanceof Uint8Array)) {
      throw new IoError('zip_encode', 'Los datos de una entrada del ZIP deben ser un Uint8Array.');
    }
    const nameBytes = encoder.encode(entry.name);
    if (nameBytes.length > 0xffff) throw new IoError('zip_name', 'Nombre de entrada demasiado largo.');
    if (entry.data.length > MAX_U32) throw new IoError('zip_limit', 'Una entrada supera los 4 GiB.');
    total += 30 + nameBytes.length + entry.data.length + 46 + nameBytes.length;
    if (total > MAX_U32) throw new IoError('zip_limit', 'El ZIP supera los 4 GiB.');
    prepared.push({
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
      stamp: dosDateTime(entry.date instanceof Date ? entry.date : now),
    });
  }

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let p = 0;
  const offsets = [];
  for (const e of prepared) {
    offsets.push(p);
    dv.setUint32(p, SIG_LOCAL, true);
    dv.setUint16(p + 4, 20, true); // versión necesaria
    dv.setUint16(p + 6, 0x0800, true); // bit 11: nombres UTF-8
    dv.setUint16(p + 8, 0, true); // método store
    dv.setUint16(p + 10, e.stamp.time, true);
    dv.setUint16(p + 12, e.stamp.day, true);
    dv.setUint32(p + 14, e.crc, true);
    dv.setUint32(p + 18, e.data.length, true);
    dv.setUint32(p + 22, e.data.length, true);
    dv.setUint16(p + 26, e.nameBytes.length, true);
    dv.setUint16(p + 28, 0, true);
    out.set(e.nameBytes, p + 30);
    out.set(e.data, p + 30 + e.nameBytes.length);
    p += 30 + e.nameBytes.length + e.data.length;
  }
  const cdStart = p;
  prepared.forEach((e, i) => {
    dv.setUint32(p, SIG_CENTRAL, true);
    dv.setUint16(p + 4, 20, true); // versión de origen
    dv.setUint16(p + 6, 20, true); // versión necesaria
    dv.setUint16(p + 8, 0x0800, true);
    dv.setUint16(p + 10, 0, true);
    dv.setUint16(p + 12, e.stamp.time, true);
    dv.setUint16(p + 14, e.stamp.day, true);
    dv.setUint32(p + 16, e.crc, true);
    dv.setUint32(p + 20, e.data.length, true);
    dv.setUint32(p + 24, e.data.length, true);
    dv.setUint16(p + 28, e.nameBytes.length, true);
    // 30 extra, 32 comentario, 34 disco, 36 atributos internos, 38 externos: todo a cero
    dv.setUint32(p + 42, offsets[i], true);
    out.set(e.nameBytes, p + 46);
    p += 46 + e.nameBytes.length;
  });
  dv.setUint32(p, SIG_EOCD, true);
  dv.setUint16(p + 8, prepared.length, true);
  dv.setUint16(p + 10, prepared.length, true);
  dv.setUint32(p + 12, p - cdStart, true);
  dv.setUint32(p + 16, cdStart, true);
  return out;
}

function zipBytes(buffer) {
  if (buffer instanceof Uint8Array) return buffer;
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  throw new IoError('zip_not_zip', 'El ZIP no es un bloque de bytes válido.');
}

async function inflateRaw(compressed, expected, name) {
  if (typeof DecompressionStream === 'undefined') {
    throw new IoError('zip_unsupported', 'Este navegador no puede descomprimir ZIP con deflate.');
  }
  if (expected === 0 && compressed.length === 0) return new Uint8Array(0);
  // La entrada se da en porciones y solo cuando se piden: así el tope de abajo corta una bomba ZIP antes
  // de que el navegador haya materializado toda la salida.
  let off = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (off >= compressed.length) {
        controller.close();
        return;
      }
      controller.enqueue(compressed.subarray(off, off + 65536));
      off += 65536;
    },
  }, { highWaterMark: 0 });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > expected) {
        throw new IoError('zip_limit', `La entrada «${name}» se descomprime a más de lo que declara (bomba ZIP).`);
      }
      chunks.push(value);
    }
  } catch (e) {
    try {
      await reader.cancel();
    } catch (_ignored) {
      // el flujo ya estaba cerrado por el error
    }
    if (e instanceof IoError) throw e;
    throw new IoError('zip_corrupt', `Los datos comprimidos de «${name}» están dañados.`);
  }
  if (total !== expected) {
    throw new IoError('zip_corrupt', `La entrada «${name}» no mide lo que declara el ZIP.`);
  }
  const out = new Uint8Array(expected);
  let o = 0;
  for (const chunk of chunks) {
    out.set(chunk, o);
    o += chunk.length;
  }
  return out;
}

/**
 * @param {ArrayBuffer|Uint8Array} buffer
 * @param {{maxEntries?: number, maxEntryBytes?: number, maxTotalBytes?: number,
 *          entryLimit?: (name: string) => number}} [limits]
 *   `entryLimit(name)` es opcional: tope de bytes propio de esa entrada (se aplica además de maxEntryBytes).
 * @returns {Promise<Map<string, Uint8Array>>}
 */
export async function readZip(buffer, limits) {
  const lim = { ...DEFAULT_LIMITS };
  const given = limits ?? {};
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (Number.isFinite(given[key]) && given[key] >= 0) lim[key] = given[key];
  }
  const entryLimit = typeof given.entryLimit === 'function' ? given.entryLimit : null;

  const b = zipBytes(buffer);
  const len = b.length;
  if (len < 22) throw new IoError('zip_not_zip', 'El fichero no es un ZIP válido (demasiado corto).');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);

  let eocd = -1;
  const lowest = Math.max(0, len - 22 - 0xffff);
  for (let p = len - 22; p >= lowest; p--) {
    if (dv.getUint32(p, true) === SIG_EOCD && p + 22 + dv.getUint16(p + 20, true) <= len) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) throw new IoError('zip_not_zip', 'El fichero no es un ZIP válido (no se encuentra el directorio central).');

  const diskNo = dv.getUint16(eocd + 4, true);
  const cdDisk = dv.getUint16(eocd + 6, true);
  const entriesHere = dv.getUint16(eocd + 8, true);
  const entryCount = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (diskNo !== 0 || cdDisk !== 0 || entriesHere !== entryCount) {
    throw new IoError('zip_unsupported', 'Los ZIP repartidos en varios discos no están soportados.');
  }
  if (entryCount === 0xffff || cdSize === MAX_U32 || cdOffset === MAX_U32) {
    throw new IoError('zip_unsupported', 'Los ZIP64 no están soportados.');
  }
  if (entryCount > lim.maxEntries) {
    throw new IoError('zip_limit', `El ZIP tiene ${entryCount} entradas y el máximo es ${lim.maxEntries}.`);
  }
  if (cdOffset + cdSize > eocd) {
    throw new IoError('zip_corrupt', 'El directorio central del ZIP se sale del fichero.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cdEnd = cdOffset + cdSize;
  const seen = new Set();
  const items = [];
  let declaredTotal = 0;
  let p = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (p + 46 > cdEnd || dv.getUint32(p, true) !== SIG_CENTRAL) {
      throw new IoError('zip_corrupt', 'El directorio central del ZIP está dañado.');
    }
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const next = p + 46 + nameLen + extraLen + commentLen;
    if (next > cdEnd) throw new IoError('zip_corrupt', 'El directorio central del ZIP está dañado.');

    let name;
    try {
      name = decoder.decode(b.subarray(p + 46, p + 46 + nameLen));
    } catch (_e) {
      throw new IoError('zip_name', 'Una entrada del ZIP tiene un nombre que no es UTF-8 válido.');
    }
    const isDir = name.endsWith('/');
    const problem = entryNameProblem(isDir ? name.slice(0, -1) : name);
    if (problem !== null) throw new IoError('zip_name', `Nombre de entrada no válido en el ZIP (${problem}).`);
    if (seen.has(name)) throw new IoError('zip_duplicate', 'El ZIP contiene dos entradas con el mismo nombre.');
    seen.add(name);

    if (flags & 1) throw new IoError('zip_unsupported', 'El ZIP está cifrado y no se puede abrir.');
    if (csize === MAX_U32 || usize === MAX_U32) {
      throw new IoError('zip_unsupported', 'Los ZIP64 no están soportados.');
    }
    if (isDir) {
      if (usize !== 0) throw new IoError('zip_corrupt', 'Una carpeta del ZIP declara contenido.');
      p = next;
      continue;
    }
    if (method !== 0 && method !== 8) {
      throw new IoError('zip_unsupported', `Método de compresión ${method} no soportado (solo store y deflate).`);
    }
    let maxForEntry = lim.maxEntryBytes;
    if (entryLimit !== null) {
      const own = entryLimit(name);
      if (Number.isFinite(own) && own >= 0) maxForEntry = Math.min(maxForEntry, own);
    }
    if (usize > maxForEntry) {
      throw new IoError('zip_limit', `La entrada «${name}» declara ${usize} bytes y supera el límite de ${maxForEntry}.`);
    }
    declaredTotal += usize;
    if (declaredTotal > lim.maxTotalBytes) {
      throw new IoError('zip_limit', 'El contenido total del ZIP supera el límite permitido.');
    }
    if (method === 0 && csize !== usize) {
      throw new IoError('zip_corrupt', `La entrada «${name}» tiene tamaños incoherentes.`);
    }
    if (localOffset + 30 > len || dv.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new IoError('zip_corrupt', `La cabecera local de «${name}» está dañada.`);
    }
    const dataStart = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
    if (dataStart + csize > len) {
      throw new IoError('zip_corrupt', `El ZIP está truncado: faltan datos de «${name}».`);
    }
    items.push({ name, method, crc, csize, usize, dataStart });
    p = next;
  }

  const result = new Map();
  for (const it of items) {
    let data;
    if (it.method === 0) {
      data = b.slice(it.dataStart, it.dataStart + it.csize);
    } else {
      data = await inflateRaw(b.subarray(it.dataStart, it.dataStart + it.csize), it.usize, it.name);
    }
    if (crc32(data) !== it.crc) {
      throw new IoError('zip_crc', `La entrada «${it.name}» no pasa la comprobación CRC-32 (fichero dañado).`);
    }
    result.set(it.name, data);
  }
  return result;
}
