// Pruebas de web/js/io/: TGA, ZIP, proyecto y ficheros.

import { test, assert, assertEqual, assertDeepEqual, assertThrows, assertRejects } from './runner.js';
import { IoError } from '../io/errors.js';
import { decodeTGA, encodeTGA } from '../io/tga.js';
import { encodeZip, readZip, crc32 } from '../io/zip.js';
import {
  validateProject, packProject, unpackProject, registerLayerType, checkPngHeader,
} from '../io/project.js';
import { exportNames, readFile } from '../io/files.js';
import { isTexturePath } from '../io/paths.js';

// ---------------------------------------------------------------- utilidades

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
}

function makeImage(width, height, seed, opaque) {
  const rnd = lcg(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rnd();
    data[i + 1] = rnd();
    data[i + 2] = rnd();
    data[i + 3] = opaque ? 255 : rnd();
  }
  return { width, height, data };
}

function px(img, x, y) {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.subarray(i, i + 4));
}

/** Construye un TGA a mano, independiente del codificador. */
function tgaBytes({ type = 2, bpp = 24, w, h, desc = 0, id = [], payload = [], cmapType = 0, cmapLen = 0, cmapDepth = 0 }) {
  const out = new Uint8Array(18 + id.length + payload.length);
  out[0] = id.length;
  out[1] = cmapType;
  out[2] = type;
  out[5] = cmapLen & 255;
  out[6] = cmapLen >> 8;
  out[7] = cmapDepth;
  out[12] = w & 255;
  out[13] = w >> 8;
  out[14] = h & 255;
  out[15] = h >> 8;
  out[16] = bpp;
  out[17] = desc;
  out.set(id, 18);
  out.set(payload, 18 + id.length);
  return out;
}

const RED_BGR = [0, 0, 255];
const GREEN_BGR = [0, 255, 0];
const BLUE_BGR = [255, 0, 0];
const WHITE_BGR = [255, 255, 255];

function u16(n) { return [n & 255, (n >> 8) & 255]; }
function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }

function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * Construye un ZIP a mano para casos hostiles. Cada item: { name, data, method, crc, csize, usize,
 * flags, lho }. opt: { entryCount, cdOffset }.
 */
function craftZip(items, opt = {}) {
  const enc = new TextEncoder();
  const body = [];
  const central = [];
  let off = 0;
  for (const it of items) {
    const nb = enc.encode(it.name);
    const data = it.data ?? new Uint8Array(0);
    const method = it.method ?? 0;
    const crc = it.crc ?? crc32(it.plain ?? data);
    const usize = it.usize ?? data.length;
    const csize = it.csize ?? data.length;
    const flags = it.flags ?? 0x0800;
    body.push(Uint8Array.from([
      ...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(method), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(csize), ...u32(usize), ...u16(nb.length), ...u16(0),
    ]), nb, data);
    central.push(Uint8Array.from([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(flags), ...u16(method), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(csize), ...u32(usize), ...u16(nb.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(it.lho ?? off),
    ]), nb);
    off += 30 + nb.length + data.length;
  }
  const cd = concat(central);
  const eocd = Uint8Array.from([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(opt.entryCount ?? items.length), ...u16(opt.entryCount ?? items.length),
    ...u32(cd.length), ...u32(opt.cdOffset ?? off), ...u16(0),
  ]);
  return concat([...body, cd, eocd]);
}

async function deflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function bytesOf(text) {
  return new TextEncoder().encode(text);
}

function pngBytes(w = 4, h = 4) {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  out.set([(w >>> 24) & 255, (w >>> 16) & 255, (w >>> 8) & 255, w & 255], 16);
  out.set([(h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255], 20);
  out.set([8, 6, 0, 0, 0], 24);
  return out;
}

function makeProject() {
  return {
    format: 'skinsiracing-project',
    version: 1,
    car: 'mx52016',
    size: 2048,
    layers: [
      { id: 'l1', type: 'fill', name: 'Base', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false, mirrorMode: 'legible', props: { color: '#c00000' } },
      { id: 'l2', type: 'image', name: 'Logo', visible: true, locked: true, opacity: 0.5, blend: 'multiply', mirror: false, mirrorMode: 'legible', props: { asset: 'a1', x: 10, y: 20, tint: null } },
    ],
    spec: { layers: [] },
    assets: { a1: { mime: 'image/png', name: 'logo.png' } },
  };
}

function invalid(mutator) {
  const p = makeProject();
  mutator(p);
  assertThrows(() => validateProject(p), 'project_invalid');
}

// ---------------------------------------------------------------- TGA

test('tga: ida y vuelta en 24 bits (alfa pasa a 255)', () => {
  const img = makeImage(37, 23, 1, false);
  const bytes = encodeTGA(img);
  assertEqual(bytes.length, 18 + 37 * 23 * 3);
  assertEqual(bytes[2], 2, 'tipo');
  assertEqual(bytes[16], 24, 'bits');
  assertEqual(bytes[17], 0x00, 'descriptor');
  const back = decodeTGA(bytes);
  assertEqual(back.width, 37);
  assertEqual(back.height, 23);
  const expected = Uint8ClampedArray.from(img.data);
  for (let i = 3; i < expected.length; i += 4) expected[i] = 255;
  assertDeepEqual(back.data, expected);
});

test('tga: ida y vuelta en 32 bits con alfa', () => {
  const img = makeImage(16, 9, 2, false);
  const bytes = encodeTGA(img, { alpha: true });
  assertEqual(bytes.length, 18 + 16 * 9 * 4);
  assertEqual(bytes[16], 32, 'bits');
  assertEqual(bytes[17], 0x08, 'descriptor');
  assertDeepEqual(decodeTGA(bytes).data, img.data);
});

test('tga: ida y vuelta de 2048x2048 en 24 bits', () => {
  const img = makeImage(2048, 2048, 3, true);
  const back = decodeTGA(encodeTGA(img));
  assertEqual(back.width, 2048);
  assertEqual(back.height, 2048);
  assertDeepEqual(back.data, img.data);
});

test('tga: el codificador escribe la fila inferior primero (origen abajo)', () => {
  const img = { width: 1, height: 2, data: Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255]) };
  const bytes = encodeTGA(img);
  assertDeepEqual(Array.from(bytes.subarray(18)), [255, 0, 0, 0, 0, 255]); // azul (abajo) y luego rojo (arriba), en BGR
});

test('tga: el codificador rechaza imágenes incoherentes', () => {
  assertThrows(() => encodeTGA({ width: 2, height: 2, data: new Uint8ClampedArray(3) }), 'tga_image');
  assertThrows(() => encodeTGA({ width: 0, height: 2, data: new Uint8ClampedArray(0) }), 'tga_size');
  assertThrows(() => encodeTGA(null), 'tga_image');
});

test('tga: decodifica sin comprimir con origen arriba y con origen abajo', () => {
  const payload = [...RED_BGR, ...GREEN_BGR, ...BLUE_BGR, ...WHITE_BGR];
  const top = decodeTGA(tgaBytes({ w: 2, h: 2, desc: 0x20, payload }));
  assertDeepEqual(px(top, 0, 0), [255, 0, 0, 255]);
  assertDeepEqual(px(top, 1, 0), [0, 255, 0, 255]);
  assertDeepEqual(px(top, 0, 1), [0, 0, 255, 255]);
  assertDeepEqual(px(top, 1, 1), [255, 255, 255, 255]);
  const bottom = decodeTGA(tgaBytes({ w: 2, h: 2, desc: 0x00, payload }));
  assertDeepEqual(px(bottom, 0, 1), [255, 0, 0, 255]);
  assertDeepEqual(px(bottom, 1, 1), [0, 255, 0, 255]);
  assertDeepEqual(px(bottom, 0, 0), [0, 0, 255, 255]);
  assertDeepEqual(px(bottom, 1, 0), [255, 255, 255, 255]);
});

test('tga: respeta el origen a la derecha', () => {
  const img = decodeTGA(tgaBytes({ w: 2, h: 1, desc: 0x30, payload: [...RED_BGR, ...GREEN_BGR] }));
  assertDeepEqual(px(img, 1, 0), [255, 0, 0, 255]);
  assertDeepEqual(px(img, 0, 0), [0, 255, 0, 255]);
});

test('tga: decodifica RLE con paquetes de repetición y literales', () => {
  const img = decodeTGA(tgaBytes({ type: 10, w: 4, h: 1, desc: 0x20, payload: [0x82, ...RED_BGR, 0x00, ...BLUE_BGR] }));
  assertDeepEqual(px(img, 0, 0), [255, 0, 0, 255]);
  assertDeepEqual(px(img, 1, 0), [255, 0, 0, 255]);
  assertDeepEqual(px(img, 2, 0), [255, 0, 0, 255]);
  assertDeepEqual(px(img, 3, 0), [0, 0, 255, 255]);
});

test('tga: un paquete RLE puede cruzar filas', () => {
  const img = decodeTGA(tgaBytes({ type: 10, w: 2, h: 2, desc: 0x20, payload: [0x82, ...GREEN_BGR, 0x00, ...WHITE_BGR] }));
  assertDeepEqual(px(img, 0, 0), [0, 255, 0, 255]);
  assertDeepEqual(px(img, 1, 0), [0, 255, 0, 255]);
  assertDeepEqual(px(img, 0, 1), [0, 255, 0, 255]);
  assertDeepEqual(px(img, 1, 1), [255, 255, 255, 255]);
});

test('tga: RLE de 32 bits con origen abajo y literal de varios píxeles', () => {
  const run = decodeTGA(tgaBytes({ type: 10, bpp: 32, w: 2, h: 2, desc: 0x08, payload: [0x83, 10, 20, 30, 40] }));
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) assertDeepEqual(px(run, x, y), [30, 20, 10, 40]);
  const raw = decodeTGA(tgaBytes({
    type: 10, bpp: 32, w: 2, h: 2, desc: 0x08,
    payload: [0x01, 1, 2, 3, 4, 5, 6, 7, 8, 0x01, 9, 10, 11, 12, 13, 14, 15, 16],
  }));
  // origen abajo: las dos primeras filas del flujo son la fila inferior (y=1) y luego la superior (y=0)
  assertDeepEqual(px(raw, 0, 1), [3, 2, 1, 4]);
  assertDeepEqual(px(raw, 1, 1), [7, 6, 5, 8]);
  assertDeepEqual(px(raw, 0, 0), [11, 10, 9, 12]);
  assertDeepEqual(px(raw, 1, 0), [15, 14, 13, 16]);
});

test('tga: salta el campo de ID y la paleta', () => {
  const withId = decodeTGA(tgaBytes({ w: 1, h: 1, id: [1, 2, 3, 4, 5], payload: RED_BGR }));
  assertDeepEqual(px(withId, 0, 0), [255, 0, 0, 255]);
  const withPalette = decodeTGA(tgaBytes({
    w: 1, h: 1, cmapType: 1, cmapLen: 2, cmapDepth: 24, payload: [9, 9, 9, 9, 9, 9, ...GREEN_BGR],
  }));
  assertDeepEqual(px(withPalette, 0, 0), [0, 255, 0, 255]);
});

test('tga: 32 bits sin bits de alfa en el descriptor se tratan como opacos', () => {
  const img = decodeTGA(tgaBytes({ bpp: 32, w: 1, h: 1, desc: 0x20, payload: [1, 2, 3, 0] }));
  assertDeepEqual(px(img, 0, 0), [3, 2, 1, 255]);
});

test('tga: gris de 8 bits, sin comprimir y RLE', () => {
  const raw = decodeTGA(tgaBytes({ type: 3, bpp: 8, w: 2, h: 1, desc: 0x20, payload: [10, 200] }));
  assertDeepEqual(px(raw, 0, 0), [10, 10, 10, 255]);
  assertDeepEqual(px(raw, 1, 0), [200, 200, 200, 255]);
  const rle = decodeTGA(tgaBytes({ type: 11, bpp: 8, w: 2, h: 1, desc: 0x20, payload: [0x81, 77] }));
  assertDeepEqual(px(rle, 1, 0), [77, 77, 77, 255]);
});

test('tga: acepta un ArrayBuffer y un Uint8Array con desplazamiento', () => {
  const bytes = tgaBytes({ w: 1, h: 1, payload: RED_BGR });
  assertEqual(decodeTGA(bytes.buffer).width, 1);
  const padded = new Uint8Array(bytes.length + 5);
  padded.set(bytes, 5);
  assertDeepEqual(px(decodeTGA(padded.subarray(5)), 0, 0), [255, 0, 0, 255]);
});

test('tga: cabecera corta', () => {
  assertThrows(() => decodeTGA(new Uint8Array(10)), 'tga_short');
  assertThrows(() => decodeTGA(new Uint8Array(0)), 'tga_short');
});

test('tga: datos sin comprimir truncados', () => {
  const bytes = tgaBytes({ w: 4, h: 4, payload: new Array(4 * 4 * 3 - 1).fill(0) });
  assertThrows(() => decodeTGA(bytes), 'tga_truncated');
});

test('tga: ID o paleta que se salen del fichero', () => {
  const bytes = tgaBytes({ w: 1, h: 1, payload: [] });
  bytes[0] = 200; // idLength mayor que el fichero
  assertThrows(() => decodeTGA(bytes), 'tga_truncated');
});

test('tga: RLE truncado', () => {
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 4, h: 1, payload: [0x00, ...RED_BGR] })), 'tga_truncated');
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 4, h: 1, payload: [0x82, 0, 0] })), 'tga_truncated');
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 8, h: 1, payload: [0x03, 0, 0, 0, 0, 0, 0] })), 'tga_truncated');
});

test('tga: RLE que se sale del tamaño de la imagen', () => {
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 2, h: 1, payload: [0x82, ...RED_BGR] })), 'tga_rle');
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 2, h: 1, payload: [0x02, ...RED_BGR, ...GREEN_BGR, ...BLUE_BGR] })), 'tga_rle');
});

test('tga: tipos y profundidades no soportados', () => {
  for (const type of [0, 1, 9, 16, 32]) {
    assertThrows(() => decodeTGA(tgaBytes({ type, w: 1, h: 1, payload: [0, 0, 0] })), 'tga_type');
  }
  assertThrows(() => decodeTGA(tgaBytes({ bpp: 16, w: 1, h: 1, payload: [0, 0] })), 'tga_bits');
  assertThrows(() => decodeTGA(tgaBytes({ bpp: 8, w: 1, h: 1, payload: [0] })), 'tga_bits');
  assertThrows(() => decodeTGA(tgaBytes({ type: 3, bpp: 24, w: 1, h: 1, payload: [0, 0, 0] })), 'tga_bits');
  assertThrows(() => decodeTGA(tgaBytes({ cmapType: 2, w: 1, h: 1, payload: [0, 0, 0] })), 'tga_type');
});

test('tga: lado cero o mayor que el máximo', () => {
  assertThrows(() => decodeTGA(tgaBytes({ w: 0, h: 4, payload: [] })), 'tga_size');
  assertThrows(() => decodeTGA(tgaBytes({ w: 4, h: 0, payload: [] })), 'tga_size');
  assertThrows(() => decodeTGA(tgaBytes({ w: 100, h: 100, payload: new Array(100 * 100 * 3).fill(0) }), { maxSide: 64 }), 'tga_size');
});

test('tga: TGA gigante con pocos datos falla sin reservar memoria', () => {
  assertThrows(() => decodeTGA(tgaBytes({ w: 65535, h: 65535, payload: [0, 0, 0] })), 'tga_size');
  assertThrows(() => decodeTGA(tgaBytes({ w: 8192, h: 8192, payload: [0, 0, 0] })), 'tga_truncated');
  assertThrows(() => decodeTGA(tgaBytes({ w: 8192, h: 8192, bpp: 32, payload: new Array(100).fill(0) })), 'tga_truncated');
});

test('tga: bomba RLE (un paquete que promete una imagen enorme)', () => {
  assertThrows(() => decodeTGA(tgaBytes({ type: 10, w: 8192, h: 8192, payload: [0xff, 1, 2, 3] })), 'tga_truncated');
});

test('tga: los errores son IoError con mensaje en castellano', () => {
  const e = assertThrows(() => decodeTGA(new Uint8Array(3)), 'tga_short');
  assert(e instanceof IoError, 'debe ser IoError');
  assert(e.message.length > 10, 'mensaje vacío');
});

// ---------------------------------------------------------------- ZIP

test('zip: CRC-32 conocido', () => {
  assertEqual(crc32(bytesOf('123456789')), 0xcbf43926);
  assertEqual(crc32(new Uint8Array(0)), 0);
  assertEqual(crc32(bytesOf('6789'), crc32(bytesOf('12345'))), 0xcbf43926);
});

test('zip: ida y vuelta con varias entradas, UTF-8 y vacías', async () => {
  const a = Uint8Array.from([1, 2, 3, 4, 5]);
  const b = new Uint8Array(0);
  const c = Uint8Array.from({ length: 70000 }, (_v, i) => i & 255);
  const zip = encodeZip([
    { name: 'a.bin', data: a },
    { name: 'carpeta/vacío ñ.txt', data: b, date: new Date(2024, 5, 1, 12, 30, 10) },
    { name: 'grande.bin', data: c },
  ]);
  const map = await readZip(zip);
  assertDeepEqual(Array.from(map.keys()), ['a.bin', 'carpeta/vacío ñ.txt', 'grande.bin']);
  assertDeepEqual(map.get('a.bin'), a);
  assertDeepEqual(map.get('carpeta/vacío ñ.txt'), b);
  assertDeepEqual(map.get('grande.bin'), c);
});

test('zip: estructura del fichero escrito (store, UTF-8, CRC, EOCD)', () => {
  const data = bytesOf('123456789');
  const zip = encodeZip([{ name: 'x.txt', data }]);
  const dv = new DataView(zip.buffer);
  assertEqual(dv.getUint32(0, true), 0x04034b50, 'firma local');
  assertEqual(dv.getUint16(6, true) & 0x0800, 0x0800, 'bit UTF-8');
  assertEqual(dv.getUint16(8, true), 0, 'método store');
  assertEqual(dv.getUint32(14, true), 0xcbf43926, 'crc');
  assertEqual(dv.getUint32(18, true), 9, 'tamaño comprimido');
  assertEqual(dv.getUint32(22, true), 9, 'tamaño');
  const eocd = zip.length - 22;
  assertEqual(dv.getUint32(eocd, true), 0x06054b50, 'firma EOCD');
  assertEqual(dv.getUint16(eocd + 10, true), 1, 'entradas');
  assertEqual(dv.getUint32(eocd + 16, true), 30 + 5 + 9, 'inicio del directorio central');
});

test('zip: un ZIP vacío es válido', async () => {
  const map = await readZip(encodeZip([]));
  assertEqual(map.size, 0);
});

test('zip: el codificador rechaza nombres peligrosos, duplicados y datos erróneos', () => {
  const d = new Uint8Array(1);
  for (const name of ['../x', '/x', 'a/../b', 'a\\b', '', 'C:/x', 'a//b', './x', 'a/']) {
    assertThrows(() => encodeZip([{ name, data: d }]), 'zip_name');
  }
  assertThrows(() => encodeZip([{ name: 'a', data: d }, { name: 'a', data: d }]), 'zip_duplicate');
  assertThrows(() => encodeZip([{ name: 'a', data: [1, 2] }]), 'zip_encode');
  assertThrows(() => encodeZip('no'), 'zip_encode');
  const many = Array.from({ length: 65536 }, (_v, i) => ({ name: `f${i}`, data: d }));
  assertThrows(() => encodeZip(many), 'zip_limit');
});

test('zip: lee entradas deflate y comprueba el CRC', async () => {
  const plain = bytesOf('hola hola hola hola hola hola hola');
  const packed = await deflateRaw(plain);
  const zip = craftZip([{ name: 'd.txt', method: 8, data: packed, plain, usize: plain.length }]);
  assertDeepEqual((await readZip(zip)).get('d.txt'), plain);
});

test('zip: CRC incorrecto (store y deflate)', async () => {
  const plain = bytesOf('contenido de prueba');
  await assertRejects(() => readZip(craftZip([{ name: 'x', data: plain, crc: 1234 }])), 'zip_crc');
  const packed = await deflateRaw(plain);
  await assertRejects(() => readZip(craftZip([{ name: 'x', method: 8, data: packed, usize: plain.length, crc: 1234 }])), 'zip_crc');
});

test('zip: nombres peligrosos al leer', async () => {
  const d = bytesOf('x');
  for (const name of ['../x', '/x', 'a/../b', 'a\\b', '', 'C:/x', 'a//b', '..']) {
    await assertRejects(() => readZip(craftZip([{ name, data: d }])), 'zip_name');
  }
});

test('zip: nombres duplicados al leer', async () => {
  const d = bytesOf('x');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: d }, { name: 'a', data: d }])), 'zip_duplicate');
});

test('zip: las carpetas se ignoran', async () => {
  const d = bytesOf('x');
  const map = await readZip(craftZip([{ name: 'assets/' }, { name: 'assets/a.png', data: d }]));
  assertDeepEqual(Array.from(map.keys()), ['assets/a.png']);
});

test('zip: bomba ZIP que declara poco y descomprime mucho', async () => {
  const plain = new Uint8Array(4 * 1024 * 1024);
  const packed = await deflateRaw(plain);
  assert(packed.length < 20000, 'la bomba de prueba debería comprimir mucho');
  const zip = craftZip([{ name: 'b.bin', method: 8, data: packed, plain, usize: 1000 }]);
  await assertRejects(() => readZip(zip), 'zip_limit');
});

test('zip: tamaños declarados por encima de los límites', async () => {
  const plain = new Uint8Array(1024 * 1024);
  const packed = await deflateRaw(plain);
  const one = craftZip([{ name: 'b.bin', method: 8, data: packed, plain, usize: plain.length }]);
  await assertRejects(() => readZip(one, { maxEntryBytes: 512 * 1024 }), 'zip_limit');
  const two = craftZip([
    { name: 'a.bin', method: 8, data: packed, plain, usize: plain.length },
    { name: 'b.bin', method: 8, data: packed, plain, usize: plain.length },
  ]);
  await assertRejects(() => readZip(two, { maxTotalBytes: 1536 * 1024 }), 'zip_limit');
  await assertRejects(() => readZip(two, { maxEntries: 1 }), 'zip_limit');
  const huge = craftZip([{ name: 'h.bin', method: 8, data: packed, usize: 0xfffffff0, crc: 0 }]);
  await assertRejects(() => readZip(huge), 'zip_limit');
  const perName = craftZip([{ name: 'x.bin', data: bytesOf('abc') }]);
  await assertRejects(() => readZip(perName, { entryLimit: () => 2 }), 'zip_limit');
});

test('zip: ficheros que no son ZIP o están dañados', async () => {
  await assertRejects(() => readZip(new Uint8Array(0)), 'zip_not_zip');
  await assertRejects(() => readZip(new Uint8Array(100).fill(7)), 'zip_not_zip');
  await assertRejects(() => readZip(42), 'zip_not_zip');
  const good = encodeZip([{ name: 'a', data: bytesOf('hola') }]);
  await assertRejects(() => readZip(good.subarray(0, good.length - 10)), 'zip_not_zip');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('hola') }], { cdOffset: 100000 })), 'zip_corrupt');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('hola') }], { entryCount: 5 })), 'zip_corrupt');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('hola'), lho: 900000 }])), 'zip_corrupt');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('abc'), csize: 5000, usize: 5000 }])), 'zip_corrupt');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('abc'), csize: 2, usize: 3 }])), 'zip_corrupt');
});

test('zip: deflate dañado', async () => {
  const garbage = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  await assertRejects(() => readZip(craftZip([{ name: 'a', method: 8, data: garbage, usize: 10, crc: 0 }])), 'zip_corrupt');
});

test('zip: cifrado y métodos no soportados', async () => {
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('x'), flags: 0x0801 }])), 'zip_unsupported');
  await assertRejects(() => readZip(craftZip([{ name: 'a', data: bytesOf('x'), method: 12 }])), 'zip_unsupported');
});

// ---------------------------------------------------------------- proyecto

test('proyecto: un proyecto válido pasa y se devuelve limpio', () => {
  const p = makeProject();
  p.extra = 'no debe pasar';
  p.layers[0].otro = 1;
  const clean = validateProject(p);
  assertDeepEqual(clean, makeProject());
});

test('proyecto: ida y vuelta de empaquetar y desempaquetar', async () => {
  const project = makeProject();
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  const zip = await packProject(project, assets);
  const back = await unpackProject(zip);
  assertDeepEqual(back.project, project);
  assertEqual(back.assets.size, 1);
  assertDeepEqual(back.assets.get('a1'), pngBytes(8, 8));
  // y también sobre un ArrayBuffer
  const again = await unpackProject(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength));
  assertDeepEqual(again.project, project);
});

test('proyecto: esquema inválido', () => {
  invalid((p) => { p.layers[0].opacity = 2; });
  invalid((p) => { p.layers[0].opacity = -0.1; });
  invalid((p) => { p.layers[0].opacity = NaN; });
  invalid((p) => { p.layers[0].blend = 'banana'; });
  invalid((p) => { p.layers[0].id = 'ID MAYÚSCULAS'; });
  invalid((p) => { p.layers[1].id = 'l1'; });
  invalid((p) => { p.layers[0].type = 'desconocido'; });
  invalid((p) => { p.layers[0].name = 'x'.repeat(201); });
  invalid((p) => { p.layers[0].visible = 'si'; });
  invalid((p) => { p.layers[0].props = []; });
  invalid((p) => { p.layers[0].props = { color: 'rojo' }; });
  invalid((p) => { p.layers[1].props = { asset: 'noexiste' }; });
  invalid((p) => { p.size = 100; });
  invalid((p) => { p.size = 5000; });
  invalid((p) => { p.size = 2048.5; });
  invalid((p) => { p.format = 'otra-cosa'; });
  invalid((p) => { p.version = 2; });
  invalid((p) => { p.car = '../etc'; });
  invalid((p) => { p.layers = {}; });
  invalid((p) => { delete p.spec; });
  invalid((p) => { p.assets.a1.mime = 'text/html'; });
  invalid((p) => { p.assets['A 1'] = { mime: 'image/png', name: 'x' }; });
  assertThrows(() => validateProject(null), 'project_invalid');
  assertThrows(() => validateProject([]), 'project_invalid');
  assertThrows(() => validateProject('texto'), 'project_invalid');
});

test('proyecto: 10000 capas se rechazan', () => {
  const p = makeProject();
  p.layers = Array.from({ length: 10000 }, (_v, i) => ({
    id: `c${i}`, type: 'fill', name: 'n', visible: true, locked: false, opacity: 1, blend: 'source-over', props: { color: '#000000' },
  }));
  assertThrows(() => validateProject(p), 'project_invalid');
});

test('proyecto: demasiados recursos y props demasiado anidadas', () => {
  const p = makeProject();
  for (let i = 0; i < 201; i++) p.assets[`r${i}`] = { mime: 'image/png', name: 'x' };
  assertThrows(() => validateProject(p), 'project_invalid');
  const q = makeProject();
  q.layers[1].props = { asset: 'a1', deep: { a: { b: { c: { d: { e: 1 } } } } } };
  assertThrows(() => validateProject(q), 'project_invalid');
});

test('proyecto: tipos de capa registrables', () => {
  registerLayerType('prueba', (props) => {
    if (typeof props.n !== 'number') throw new Error('falta n');
  });
  const p = makeProject();
  p.layers.push({ id: 'l3', type: 'prueba', name: 'T', visible: true, locked: false, opacity: 1, blend: 'screen', props: { n: 3 } });
  assertEqual(validateProject(p).layers.length, 3);
  p.layers[2].props = { n: 'x' };
  assertThrows(() => validateProject(p), 'project_invalid');
  assertThrows(() => registerLayerType('MAL TIPO', () => {}), undefined);
});

test('proyecto: empaquetar rechaza recursos que no son PNG, faltan o sobran', async () => {
  const project = makeProject();
  await assertRejects(() => packProject(project, new Map([['a1', Uint8Array.from([1, 2, 3, 4])]])), 'project_asset');
  await assertRejects(() => packProject(project, new Map()), 'project_missing');
  await assertRejects(() => packProject(project, new Map([['a1', pngBytes()], ['otro', pngBytes()]])), 'project_asset');
  await assertRejects(() => packProject(project, new Map([['a1', pngBytes(5000, 5000)]])), 'project_asset');
  await assertRejects(() => packProject({ ...project, size: 1 }, new Map([['a1', pngBytes()]])), 'project_invalid');
});

test('proyecto: desempaquetar un ZIP que no es un proyecto', async () => {
  await assertRejects(() => unpackProject(encodeZip([{ name: 'otro.txt', data: bytesOf('x') }])), 'zip_limit');
  await assertRejects(() => unpackProject(encodeZip([])), 'project_missing');
  await assertRejects(() => unpackProject(encodeZip([{ name: 'project.json', data: bytesOf('{no es json') }])), 'project_invalid');
  await assertRejects(() => unpackProject(encodeZip([{ name: 'project.json', data: bytesOf('{"format":"x"}') }])), 'project_invalid');
  const json = bytesOf(JSON.stringify(makeProject()));
  await assertRejects(() => unpackProject(encodeZip([{ name: 'project.json', data: json }])), 'project_missing');
  await assertRejects(() => unpackProject(encodeZip([
    { name: 'project.json', data: json }, { name: 'assets/a1.png', data: Uint8Array.from([1, 2, 3]) },
  ])), 'project_asset');
  await assertRejects(() => unpackProject(new Uint8Array(50)), 'zip_not_zip');
});

test('proyecto: conserva mirror en la ida y vuelta (false si falta)', async () => {
  const p = makeProject();
  p.layers[0].mirror = true;
  assertDeepEqual(validateProject(p).layers.map((l) => l.mirror), [true, false]);
  const { project } = await unpackProject(await packProject(p, new Map([['a1', pngBytes()]])));
  assertDeepEqual(project.layers.map((l) => l.mirror), [true, false]);
  invalid((bad) => { bad.layers[0].mirror = 'si'; });
});

test('proyecto: tint de imagen válido, no válido a null y ausente a null (ida y vuelta)', async () => {
  const p = makeProject();
  delete p.layers[1].props.tint;
  assertEqual(validateProject(p).layers[1].props.tint, null, 'ausente');
  for (const [value, expected] of [
    ['#112233', '#112233'], ['#11223344', '#11223344'], ['rojo', null], ['#fff', null], [7, null], [null, null],
  ]) {
    p.layers[1].props.tint = value;
    assertEqual(validateProject(p).layers[1].props.tint, expected, String(value));
  }
  p.layers[1].props.tint = '#ff0000';
  const { project } = await unpackProject(await packProject(p, new Map([['a1', pngBytes()]])));
  assertEqual(project.layers[1].props.tint, '#ff0000');
});

test('proyecto: conserva mirrorMode (legible si falta) y un valor raro cae a legible', async () => {
  const p = makeProject();
  p.layers[0].mirror = true;
  delete p.layers[0].mirrorMode;
  assertDeepEqual(validateProject(p).layers.map((l) => l.mirrorMode), ['legible', 'legible']);
  p.layers[0].mirrorMode = 'espejo';
  assertDeepEqual(validateProject(p).layers.map((l) => l.mirrorMode), ['espejo', 'legible']);
  const { project } = await unpackProject(await packProject(p, new Map([['a1', pngBytes()]])));
  assertDeepEqual(project.layers.map((l) => l.mirrorMode), ['espejo', 'legible']);
  for (const bad of ['raro', 7, null, { modo: 'espejo' }]) {
    p.layers[0].mirrorMode = bad;
    assertDeepEqual(validateProject(p).layers.map((l) => l.mirrorMode), ['legible', 'legible']);
  }
});

test('zip: una bomba se corta sin haber entregado toda la entrada al descompresor', async () => {
  // Datos poco compresibles al principio: la entrada comprimida ocupa mucho más de una porción.
  const rnd = lcg(7);
  const plain = new Uint8Array(2 * 1024 * 1024);
  for (let i = 0; i < 1024 * 1024; i++) plain[i] = rnd();
  const data = await deflateRaw(plain);
  const zip = craftZip([{ name: 'a.bin', data, method: 8, usize: 1000, plain }]);

  const Native = globalThis.DecompressionStream;
  let fed = 0;
  let largest = 0;
  globalThis.DecompressionStream = class {
    constructor(format) {
      const counter = new TransformStream({
        transform(chunk, controller) {
          fed += chunk.length;
          largest = Math.max(largest, chunk.length);
          controller.enqueue(chunk);
        },
      });
      this.writable = counter.writable;
      this.readable = counter.readable.pipeThrough(new Native(format));
    }
  };
  try {
    await assertRejects(() => readZip(zip), 'zip_limit');
  } finally {
    globalThis.DecompressionStream = Native;
  }
  assert(largest > 0 && largest <= 65536, `porción de ${largest} bytes`);
  assert(fed < data.length / 2, `se entregaron ${fed} de ${data.length} bytes`);
});

test('proyecto: tope de píxeles sumando todos los recursos', async () => {
  const project = makeProject();
  const assets = new Map();
  for (let i = 1; i <= 5; i++) {
    project.assets[`a${i}`] = { mime: 'image/png', name: `${i}.png` };
    assets.set(`a${i}`, pngBytes(4096, 4096));
  }
  await assertRejects(() => packProject(project, assets), 'project_asset');
  const entries = [{ name: 'project.json', data: bytesOf(JSON.stringify(project)) }];
  for (const [id, data] of assets) entries.push({ name: `assets/${id}.png`, data });
  await assertRejects(() => unpackProject(encodeZip(entries)), 'project_asset');
  // Cuatro de 4096x4096 son justo 64 megapíxeles.
  delete project.assets.a5;
  assets.delete('a5');
  const { assets: loaded } = await unpackProject(await packProject(project, assets));
  assertEqual(loaded.size, 4);
});

test('proyecto: cabecera PNG', () => {
  checkPngHeader(pngBytes(4096, 4096), 'ok');
  assertThrows(() => checkPngHeader(pngBytes(4097, 1), 'x'), 'project_asset');
  assertThrows(() => checkPngHeader(pngBytes(0, 1), 'x'), 'project_asset');
  assertThrows(() => checkPngHeader(new Uint8Array(10), 'x'), 'project_asset');
});

test('proyecto: las props salen solo con las claves de su tipo', () => {
  const p = makeProject();
  p.layers[0].props.color2 = 'url(/x)';
  p.layers[0].props.asset = 'nada';
  p.layers[1].props.color = { toString: 1 };
  const clean = validateProject(p);
  assertDeepEqual(clean.layers[0].props, makeProject().layers[0].props);
  assertDeepEqual(clean.layers[1].props, makeProject().layers[1].props);
});

test('proyecto: no se empaqueta lo que luego no se podría abrir', async () => {
  const project = makeProject();
  const big = new Uint8Array(80 * 1024 * 1024 + 1);
  big.set(pngBytes(8, 8));
  await assertRejects(() => packProject(project, new Map([['a1', big]])), 'project_asset');

  // Cuatro recursos de 70 MiB pasan de los 256 MiB en total (el mismo buffer: no se llega a copiar).
  const medium = big.subarray(0, 70 * 1024 * 1024);
  const assets = new Map();
  for (let i = 1; i <= 4; i++) {
    project.assets[`a${i}`] = { mime: 'image/png', name: `${i}.png` };
    assets.set(`a${i}`, medium);
  }
  await assertRejects(() => packProject(project, assets), 'project_asset');

  // project.json de más de 4 MiB, con un tipo que admite props voluminosas.
  registerLayerType('voluminosa', () => {});
  const props = {};
  for (let i = 0; i < 64; i++) props[`k${i}`] = 'x'.repeat(200);
  const heavy = makeProject();
  heavy.layers = Array.from({ length: 400 }, (_v, i) => ({ ...heavy.layers[0], id: `c${i}`, type: 'voluminosa', props }));
  heavy.assets = {};
  await assertRejects(() => packProject(heavy, new Map()), 'project_invalid');
});

test('rutas: solo textures/<nombre>.png', () => {
  assert(isTexturePath('textures/car_decal-2.png'));
  for (const bad of [
    'textures/%2e%2e/%2e%2e/x.png', 'textures/.\t./x.png', 'textures/.\n./x.png', 'textures/../x.png',
    'textures/a/b.png', 'textures\\x.png', '/textures/x.png', 'textures/x.png?y', 'textures/x.jpg', 'textures/.png',
    null, 5,
  ]) {
    assertEqual(isTexturePath(bad), false, `no debe admitir ${JSON.stringify(bad)}`);
  }
});

// ---------------------------------------------------------------- ficheros

test('files: nombres de exportación', () => {
  assertDeepEqual(exportNames('123456'), { paint: 'car_123456.tga', spec: 'car_spec_123456.tga' });
  assertDeepEqual(exportNames(42), { paint: 'car_42.tga', spec: 'car_spec_42.tga' });
  assertDeepEqual(exportNames('123456', { decal: true }), {
    paint: 'car_123456.tga', spec: 'car_spec_123456.tga', decal: 'car_decal_123456.tga',
  });
  assertDeepEqual(exportNames('123456', { ownNumber: true, decal: true }), {
    paint: 'car_num_123456.tga', spec: 'car_spec_123456.tga', decal: 'car_decal_123456.tga',
  });
  assertDeepEqual(exportNames('123456', { decal: false }), { paint: 'car_123456.tga', spec: 'car_spec_123456.tga' });
  for (const bad of ['', '12a', '../1', '1 2', 'x', null, undefined, '1234567890123']) {
    assertThrows(() => exportNames(bad), 'file_name');
  }
});

test('files: readFile comprueba el tamaño antes de leer', async () => {
  let read = false;
  const fake = { size: 10 ** 9, arrayBuffer() { read = true; return Promise.resolve(new ArrayBuffer(0)); } };
  await assertRejects(() => readFile(fake, 1024), 'file_too_large');
  assertEqual(read, false, 'no debe leer un fichero demasiado grande');
  const real = new File([Uint8Array.from([1, 2, 3, 4, 5])], 'a.bin');
  const buffer = await readFile(real, 10);
  assertEqual(buffer.byteLength, 5);
  await assertRejects(() => readFile(real, 4), 'file_too_large');
  await assertRejects(() => readFile(null, 4), 'file_input');
});
