// Pruebas de image-check, saveFiles, coverage, finishes, guide-slots y align.

import { test, assert, assertEqual, assertDeepEqual, assertThrows, assertRejects } from './runner.js';
import { checkImageBytes } from '../io/image-check.js';
import { exportNames, saveFiles } from '../io/files.js';
import { rasterizeCoverage, boxCoverage, layerVisibility3d } from '../editor/coverage.js';
import {
  CLEARCOAT, FINISHES, channelsToColor, colorToChannels, finishIdFor, finishLayerFor, tintImage,
} from '../editor/finishes.js';
import { findSlots, slotRotation } from '../editor/guide-slots.js';
import { centerPatch } from '../editor/align.js';
import { validateLayerProps } from '../editor/layers.js';
import { layerBox } from '../editor/hittest.js';
import { readImage, tgaCanvas } from '../ui/image-import.js';
import { decodeTGA, encodeTGA } from '../io/tga.js';
import { crc32 } from '../io/zip.js';
import { createCompositor } from '../editor/compositor.js';
import { splitDecalDoc } from '../editor/decal.js';
import { createFinishActions } from '../ui/finish-actions.js';
import { createStore, createEmptyDoc } from '../editor/store.js';

// ---------------------------------------------------------------- image-check

async function encoded(mime) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(64, 64);
  // Ruido determinista, para que el fichero no quede diminuto al comprimirlo.
  let seed = 1;
  for (let i = 0; i < image.data.length; i++) {
    seed = (seed * 48271) % 2147483647;
    image.data[i] = i % 4 === 3 ? 255 : seed & 255;
  }
  ctx.putImageData(image, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime));
  return new Uint8Array(await blob.arrayBuffer());
}

test('image-check: PNG y JPEG buenos', async () => {
  assertEqual(await checkImageBytes(await encoded('image/png')), 'image/png');
  assertEqual(await checkImageBytes(await encoded('image/jpeg')), 'image/jpeg');
});

test('image-check: PNG truncado, sin IEND o con CRC roto', async () => {
  const png = await encoded('image/png');
  assert(png.length > 600, 'el PNG de prueba es demasiado pequeño');
  await assertRejects(() => checkImageBytes(png.slice(0, 500)), 'image_damaged');
  await assertRejects(() => checkImageBytes(png.slice(0, -12)), 'image_damaged');
  await assertRejects(() => checkImageBytes(png.slice(0, 8)), 'image_damaged');
  const broken = png.slice();
  broken[broken.length - 20] ^= 1; // dentro del último IDAT
  await assertRejects(() => checkImageBytes(broken), 'image_damaged');
  const huge = png.slice();
  huge.set([0xff, 0xff, 0xff, 0xff], 8); // longitud absurda
  await assertRejects(() => checkImageBytes(huge), 'image_damaged');
});

test('image-check: JPEG truncado y otros formatos', async () => {
  const jpeg = await encoded('image/jpeg');
  await assertRejects(() => checkImageBytes(jpeg.slice(0, Math.floor(jpeg.length / 2))), 'image_damaged');
  await assertRejects(() => checkImageBytes(jpeg.slice(0, -2)), 'image_damaged');
  // Una miniatura en APP1, con su SOS y su EOI, no vale como final de la imagen principal.
  const app1 = [0xff, 0xe1, 0x00, 0x08, 0xff, 0xda, 0xff, 0xd9, 0x00, 0x00];
  const thumb = new Uint8Array([0xff, 0xd8, ...app1, 0xff, 0xda, 0x00, 0x02, 0x11, 0x22]);
  await assertRejects(() => checkImageBytes(thumb), 'image_damaged');
  await assertRejects(() => checkImageBytes(new TextEncoder().encode('GIF89a......')), 'image_type');
  await assertRejects(() => checkImageBytes(new Uint8Array(0)), 'image_type');
});

// ---------------------------------------------------------------- JPEG con marcador falso

// JPEG en gris sin datos útiles: DQT, SOF, dos DHT, SOS y EOI.
function jpegBody(side) {
  const table = (id) => [0xff, 0xc4, 0x00, 0x14, id, 0x01, ...new Array(16).fill(0)];
  return [
    0xff, 0xdb, 0x00, 0x43, 0x00, ...new Array(64).fill(0x10),
    0xff, 0xc0, 0x00, 0x0b, 0x08, side >> 8, side & 255, side >> 8, side & 255, 0x01, 0x01, 0x11, 0x00,
    ...table(0x00), ...table(0x10),
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ];
}

// El mismo fichero que out/r-f2-seg2/hidden<side>.jpg: la imagen grande va tras FF 00, que libjpeg ignora y
// un lector que salte por longitud no ve; detrás, una de 8x8.
function hiddenJpeg(side) {
  const hidden = [...jpegBody(side), 0xff, 0xd9];
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0x00, 0x00, hidden.length + 2, ...hidden, ...jpegBody(8), 0x00, 0xff, 0xd9,
  ]);
}

async function withBitmapStub(stub, fn) {
  const original = window.createImageBitmap;
  window.createImageBitmap = stub;
  try {
    await fn();
  } finally {
    window.createImageBitmap = original;
  }
}

test('image-import: un JPEG que esconde otro tras FF 00 se rechaza sin decodificar', async () => {
  let decoded = 0;
  await withBitmapStub(async () => {
    decoded += 1;
    return { width: 8, height: 8, close() {} };
  }, async () => {
    for (const side of [6000, 12000]) {
      const bytes = hiddenJpeg(side);
      assertEqual(bytes.length, 283);
      await assertRejects(() => checkImageBytes(bytes), 'image_damaged');
      await assertRejects(() => readImage(new File([bytes], 'logo.jpg')));
    }
  });
  assertEqual(decoded, 0);
});

test('image-import: se descarta un bitmap que no mide lo que dice la cabecera', async () => {
  const png = await encoded('image/png');
  let closed = 0;
  const sized = (width, height) => async () => ({ width, height, close() { closed += 1; } });
  await withBitmapStub(sized(6000, 6000), () => assertRejects(() => readImage(new File([png], 'logo.png'))));
  assertEqual(closed, 1);
  await withBitmapStub(sized(64, 64), async () => {
    assertEqual((await readImage(new File([png], 'logo.png'))).width, 64);
  });
  assertEqual(closed, 1);
});

// ---------------------------------------------------------------- PNG con el IDAT corto o largo

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// PNG con cabecera y CRC correctos: el IDAT (partido en `parts` bloques) es el zlib que se le pase.
function pngWith(width, height, zlib, { depth = 8, color = 6, interlace = 0, parts = 1 } = {}) {
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr.set([depth, color, 0, 0, interlace], 8);
  const step = Math.ceil(zlib.length / parts);
  const idat = Array.from({ length: parts }, (_, i) => chunk('IDAT', zlib.subarray(i * step, (i + 1) * step)));
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return concat([signature, chunk('IHDR', ihdr), ...idat, chunk('IEND', new Uint8Array(0))]);
}

function concat(list) {
  const out = new Uint8Array(list.reduce((n, a) => n + a.length, 0));
  let p = 0;
  for (const a of list) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

test('image-check: el IDAT debe dar exactamente las filas de IHDR', async () => {
  // 10x10: RGBA de 8 bits, gris de 1 bit, RGB de 16 bits y RGBA entrelazado (Adam7: 20 filas).
  const cases = [
    [410, {}], [30, { depth: 1, color: 0 }], [610, { depth: 16, color: 2 }], [420, { interlace: 1 }],
  ];
  for (const [size, options] of cases) {
    const good = pngWith(10, 10, await deflate(new Uint8Array(size)), options);
    assertEqual(await checkImageBytes(good), 'image/png');
    for (const wrong of [size - 1, size + 1]) {
      const bad = pngWith(10, 10, await deflate(new Uint8Array(wrong)), options);
      await assertRejects(() => checkImageBytes(bad), 'image_damaged');
    }
  }
  const split = pngWith(10, 10, await deflate(new Uint8Array(410)), { parts: 3 });
  assertEqual(await checkImageBytes(split), 'image/png');
});

test('image-check: datos cortos, basura o bomba en el IDAT', async () => {
  const short = pngWith(2048, 2048, await deflate(new Uint8Array(100)));
  await assertRejects(() => checkImageBytes(short), 'image_damaged');
  await assertRejects(() => readImage(new File([short], 'idat-corto.png')), 'image_damaged');
  await assertRejects(() => checkImageBytes(pngWith(10, 10, new Uint8Array(40).fill(7))), 'image_damaged');
  const cut = (await deflate(new Uint8Array(410))).slice(0, -5);
  await assertRejects(() => checkImageBytes(pngWith(10, 10, cut)), 'image_damaged');
  const bomb = pngWith(1, 1, await deflate(new Uint8Array(32 * 1024 * 1024)));
  await assertRejects(() => checkImageBytes(bomb), 'image_damaged');
});

// ---------------------------------------------------------------- TGA de 32 bits importado

// Exporta una imagen de 4x4 con alfas 0, parciales y 255, la reimporta y la compone en el mapa dado.
function reimport(target, mode) {
  const size = 4;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([(i * 37) % 256, 200, (i * 91) % 256, [0, 1, 128, 255][i % 4]], i * 4);
  const bytes = encodeTGA({ width: size, height: size, data }, { alpha: true });
  const image = tgaCanvas(decodeTGA(bytes), { target, mode });
  const base = document.createElement('canvas');
  base.width = size;
  base.height = size;
  const compositor = createCompositor({ size, getTemplateImage: () => base });
  const layers = [{
    id: 'l1', type: 'image', name: 'tga', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, props: { asset: 'a1', x: 0, y: 0, w: size, h: size, rotation: 0 },
  }];
  const doc = { layers, spec: { layers }, assets: new Map([['a1', { image }]]) };
  assertEqual(compositor.render({ doc }, target).length, 0);
  return { data, out: compositor.canvas.getContext('2d').getImageData(0, 0, size, size).data };
}

test('image-import: un TGA de 32 bits conserva el RGB en el acabado y como base', () => {
  for (const [target, mode] of [['spec', 'base'], ['spec', 'layer'], ['paint', 'base']]) {
    const { data, out } = reimport(target, mode);
    const expected = data.map((value, i) => (i % 4 === 3 ? 255 : value));
    assertDeepEqual(out, expected, `${target}/${mode}`);
  }
  // Una capa nueva de pintura mantiene su transparencia.
  assertEqual(reimport('paint', 'layer').out[3], 0);
});

// ---------------------------------------------------------------- ficheros

test('files: con dorsal propio la pintura es car_num_', () => {
  assertDeepEqual(exportNames('123', { ownNumber: true }), { paint: 'car_num_123.tga', spec: 'car_spec_123.tga' });
  assertDeepEqual(exportNames('123', { ownNumber: false }), { paint: 'car_123.tga', spec: 'car_spec_123.tga' });
  assertDeepEqual(exportNames('123', { ownNumber: true, decal: true }), {
    paint: 'car_num_123.tga', spec: 'car_spec_123.tga', decal: 'car_decal_123.tga',
  });
});

// ---------------------------------------------------------------- capa decal

test('decal: el relleno no se cuela, el texto va al decal con alfa 0 de fondo y TGA de 32 bits', () => {
  const size = 64;
  const fillLayer = {
    id: 'l1', type: 'fill', name: 'Base', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, mirrorMode: 'legible', props: { color: '#c00000' },
  };
  const textLayer = {
    id: 'l2', type: 'text', name: 'Texto', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, mirrorMode: 'legible',
    props: {
      text: 'HOLA', font: 'sans-serif', size: 28, weight: 700, x: 32, y: 32, rotation: 0,
      color: '#ffffff', align: 'center',
    },
  };
  const hiddenImage = {
    id: 'l3', type: 'image', name: 'Logo oculta', visible: false, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, mirrorMode: 'legible',
    props: { asset: 'a1', x: 0, y: 0, w: 8, h: 8, rotation: 0, tint: null },
  };
  const doc = { ...createEmptyDoc('mx52016', size), layers: [fillLayer, textLayer, hiddenImage] };
  const split = splitDecalDoc(doc);
  assertEqual(split.hasDecal, true);
  assertEqual(split.decalDoc.layers.length, 1);
  assertEqual(split.decalDoc.layers[0].id, 'l2');
  assertEqual(split.paintDoc.layers.length, 2);
  assert(!split.paintDoc.layers.some((layer) => layer.id === 'l2'), 'el texto sale de la pintura');

  const hiddenOnly = splitDecalDoc({ ...doc, layers: [fillLayer, hiddenImage] });
  assertEqual(hiddenOnly.hasDecal, false);
  assertEqual(hiddenOnly.decalDoc.layers.length, 0);

  const read = (compositor) => compositor.canvas.getContext('2d').getImageData(0, 0, size, size).data;

  const paintCompositor = createCompositor({ size, getTemplateImage: () => null });
  assertEqual(paintCompositor.render({ doc: split.paintDoc }, 'paint').length, 0);
  const paint = read(paintCompositor);
  let leakedText = 0;
  for (let i = 1; i < paint.length; i += 4) if (paint[i] > 0) leakedText++;
  assertEqual(leakedText, 0, 'la pintura no debe tener el texto blanco encima del relleno rojo');

  // El documento completo sí dibuja el texto: la prueba de arriba es significativa.
  const fullCompositor = createCompositor({ size, getTemplateImage: () => null });
  assertEqual(fullCompositor.render({ doc }, 'paint').length, 0);
  const full = read(fullCompositor);
  let textPixels = 0;
  for (let i = 1; i < full.length; i += 4) if (full[i] > 200) textPixels++;
  assert(textPixels > 0, 'el texto debe dibujarse en el documento completo');

  const decalCompositor = createCompositor({ size, getTemplateImage: () => null });
  assertEqual(decalCompositor.render({ doc: split.decalDoc }, 'paint').length, 0);
  const decal = read(decalCompositor);
  assertEqual(decal[3], 0, 'el fondo del decal debe quedar con alfa 0');
  let covered = 0;
  for (let i = 3; i < decal.length; i += 4) if (decal[i] > 0) covered++;
  assert(covered > 0, 'el texto debe aparecer en el decal');

  const bytes = encodeTGA({ width: size, height: size, data: decal }, { alpha: true });
  assertEqual(bytes[16], 32, 'el TGA del decal debe ser de 32 bits');
  const back = decodeTGA(bytes);
  assertDeepEqual(back.data, decal, 'el alfa del decal debe conservarse al releerlo');
  assertEqual(back.data[3], 0);
});

test('decal: el texto con estilo pegatina sale completo en el decal', () => {
  const size = 64;
  const fillLayer = {
    id: 'l1', type: 'fill', name: 'Base', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, mirrorMode: 'legible', props: { color: '#303030' },
  };
  const stickerText = {
    id: 'l2', type: 'text', name: 'Pegatina', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, mirrorMode: 'legible',
    props: {
      text: '█', font: 'monospace', size: 28, weight: 400, x: 32, y: 32, rotation: 0, color: '#ffffff', align: 'center',
      plate: { color: '#0000ff', padding: 6, radius: 0 },
      outline: { color: '#00ff00', width: 6 },
      cutBorder: { color: '#ff0000', width: 10 },
    },
  };
  const doc = { ...createEmptyDoc('mx52016', size), layers: [fillLayer, stickerText] };
  const split = splitDecalDoc(doc);
  assertEqual(split.hasDecal, true);
  assertEqual(split.decalDoc.layers.length, 1);
  const compositor = createCompositor({ size, getTemplateImage: () => null });
  assertEqual(compositor.render({ doc: split.decalDoc }, 'paint').length, 0);
  const data = compositor.canvas.getContext('2d').getImageData(0, 0, size, size).data;
  let plate = 0;
  let outline = 0;
  let border = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (b > 200 && r < 60 && g < 60) plate++;
    if (g > 200 && r < 60 && b < 60) outline++;
    if (r > 200 && g < 60 && b < 60) border++;
  }
  assert(plate > 0, 'la placa debe salir en el decal');
  assert(outline > 0, 'el contorno debe salir en el decal');
  assert(border > 0, 'el borde recortado debe salir en el decal');
  assertEqual(data[3], 0, 'el fondo del decal queda transparente');
});

function fakeDirectory(existing = []) {
  const files = new Map(existing.map((name) => [name, null]));
  return {
    files,
    async getFileHandle(name, { create = false } = {}) {
      if (!files.has(name)) {
        if (!create) throw new DOMException('no existe', 'NotFoundError');
        files.set(name, null);
      }
      return {
        async createWritable() {
          let pending = null;
          return {
            async write(blob) { pending = new Uint8Array(await blob.arrayBuffer()); },
            async close() { files.set(name, pending); },
            async abort() {},
          };
        },
      };
    },
  };
}

const twoFiles = async () => [
  { name: 'car_1.tga', bytes: new Uint8Array([1, 2]), mime: 'image/x-tga' },
  { name: 'car_spec_1.tga', bytes: new Uint8Array([3]), mime: 'image/x-tga' },
];

test('files: saveFiles escribe en la carpeta elegida, con el selector antes de generar', async () => {
  const directory = fakeDirectory();
  const order = [];
  const result = await saveFiles(async () => {
    order.push('build');
    return twoFiles();
  }, {
    pickDirectory: async () => {
      order.push('pick');
      return directory;
    },
    confirmOverwrite: async () => {
      throw new Error('no había nada que sobrescribir');
    },
  });
  assertDeepEqual(result, { saved: true, how: 'directory' });
  assertDeepEqual(order, ['pick', 'build']);
  assertDeepEqual(directory.files.get('car_1.tga'), new Uint8Array([1, 2]));
  assertDeepEqual(directory.files.get('car_spec_1.tga'), new Uint8Array([3]));
});

test('files: saveFiles pide confirmación antes de sobrescribir y respeta el no', async () => {
  const directory = fakeDirectory(['car_1.tga']);
  const asked = [];
  const options = (answer) => ({
    pickDirectory: async () => directory,
    confirmOverwrite: async (names) => {
      asked.push(names);
      return answer;
    },
  });
  assertDeepEqual(await saveFiles(twoFiles, options(false)), { saved: false, how: 'directory' });
  assertEqual(directory.files.get('car_1.tga'), null);
  assert(!directory.files.has('car_spec_1.tga'), 'no debía escribir ninguno');
  assertDeepEqual(await saveFiles(twoFiles, options(true)), { saved: true, how: 'directory' });
  assertDeepEqual(directory.files.get('car_1.tga'), new Uint8Array([1, 2]));
  assertDeepEqual(asked, [['car_1.tga'], ['car_1.tga']]);
});

test('files: saveFiles cancelado no genera ni escribe', async () => {
  let built = false;
  const result = await saveFiles(async () => {
    built = true;
    return twoFiles();
  }, {
    pickDirectory: async () => {
      throw new DOMException('cancelado', 'AbortError');
    },
  });
  assertDeepEqual(result, { saved: false, how: 'directory' });
  assertEqual(built, false);
});

test('files: saveFiles sin selector de carpeta descarga cada fichero', async () => {
  const names = [];
  const originalClick = HTMLAnchorElement.prototype.click;
  const originalPicker = window.showSaveFilePicker;
  HTMLAnchorElement.prototype.click = function click() {
    names.push(this.download);
  };
  window.showSaveFilePicker = undefined;
  try {
    assertDeepEqual(await saveFiles(twoFiles, { pickDirectory: null }), { saved: true, how: 'download' });
  } finally {
    HTMLAnchorElement.prototype.click = originalClick;
    window.showSaveFilePicker = originalPicker;
  }
  assertDeepEqual(names, ['car_1.tga', 'car_spec_1.tga']);
});

test('files: saveFiles convierte un fallo de escritura en IoError', async () => {
  const directory = {
    async getFileHandle() {
      throw new DOMException('denegado', 'NotAllowedError');
    },
  };
  await assertRejects(() => saveFiles(twoFiles, { pickDirectory: async () => directory }), 'file_save');
});

// ---------------------------------------------------------------- cobertura

const SIZE = 2048;
const quad = (u0, v0, u1, v1) => [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
const cell = (mask, u, v) => mask.data[Math.floor(v * mask.res) * mask.res + Math.floor(u * mask.res)];
const measureText = () => ({ left: 50, right: 50, ascent: 20, descent: 20 });
const layerOf = (type, props, mirror = false) => ({ id: 'l1', type, name: 'capa', visible: true, mirror, props });
const rectAt = (x, y, w, h, mirror = false) => layerOf('rect', { x, y, w, h, rotation: 0, radius: 0, color: '#ff0000' }, mirror);
const context = (mirrorC = null) => ({ size: SIZE, mirrorC, measureText, assets: new Map() });

test('coverage: triángulos de sentido contrario solapados no dejan agujero', () => {
  const triangle = [0.1, 0.1, 0.9, 0.1, 0.1, 0.9];
  const reversed = [0.1, 0.1, 0.1, 0.9, 0.9, 0.1];
  const mask = rasterizeCoverage(new Float32Array([...triangle, ...reversed]), 64);
  assertEqual(mask.res, 64);
  assertEqual(mask.data.length, 64 * 64);
  assertEqual(cell(mask, 0.3, 0.3), 1);
  assertEqual(cell(mask, 0.8, 0.8), 0);
});

test('coverage: sin triángulos todo queda oculto y se rechazan datos cortados', () => {
  assert(rasterizeCoverage(new Float32Array(0), 16).data.every((v) => v === 0));
  assertThrows(() => rasterizeCoverage(new Float32Array(5), 16));
});

test('coverage: boxCoverage a medias y fuera de la plantilla', () => {
  const mask = rasterizeCoverage(new Float32Array(quad(0, 0, 0.5, 1)), 512);
  const box = (cx, w = 512) => ({ cx, cy: 1024, w, h: 512, rotation: 0 });
  assertEqual(boxCoverage(mask, SIZE, box(512), 'rect'), 1);
  assertEqual(boxCoverage(mask, SIZE, box(1024), 'rect'), 0.5);
  assertEqual(boxCoverage(mask, SIZE, box(1024), 'ellipse'), 0.5);
  assertEqual(boxCoverage(mask, SIZE, box(-1000), 'rect'), 0);
  assertEqual(boxCoverage(mask, SIZE, box(512, 0), 'ellipse'), 0);
});

test('coverage: layerVisibility3d dentro, fuera y a medias', () => {
  const mask = rasterizeCoverage(new Float32Array(quad(0, 0, 0.5, 1)), 512);
  assertEqual(layerVisibility3d(rectAt(100, 100, 400, 400), mask, context()), 'visible');
  assertEqual(layerVisibility3d(rectAt(1500, 100, 400, 400), mask, context()), 'hidden');
  assertEqual(layerVisibility3d(rectAt(800, 100, 800, 400), mask, context()), 'partial');
  const text = layerOf('text', { x: 1600, y: 500, rotation: 0 });
  assertEqual(layerVisibility3d(text, mask, context()), 'hidden');
  assertEqual(layerVisibility3d(layerOf('fill', { color: '#000000' }), mask, context()), null);
  assertEqual(layerVisibility3d(rectAt(100, 100, 400, 400), null, context()), null);
});

test('coverage: layerVisibility3d con simetría', () => {
  const mask = rasterizeCoverage(new Float32Array(quad(0, 0, 0.5, 0.5)), 512);
  const see = (layer) => layerVisibility3d(layer, mask, context(1024));
  assertEqual(see(rectAt(100, 100, 400, 400)), 'visible');
  assertEqual(see(rectAt(100, 100, 400, 400, true)), 'partial'); // la copia cae fuera
  assertEqual(see(rectAt(100, 1500, 400, 400, true)), 'partial'); // solo se ve la copia
  assertEqual(see(rectAt(1500, 100, 400, 400, true)), 'hidden');
  const both = rasterizeCoverage(new Float32Array(quad(0, 0, 0.5, 1)), 512);
  assertEqual(layerVisibility3d(rectAt(100, 100, 400, 400, true), both, context(1024)), 'visible');
});

// ---------------------------------------------------------------- acabados

test('finishes: valores y conversión de canales', () => {
  assertEqual(CLEARCOAT, 0);
  assertDeepEqual(FINISHES.map((f) => [f.id, f.label, f.color]), [
    ['gloss', 'Brillo', '#001000'],
    ['satin', 'Satinado', '#006000'],
    ['matte', 'Mate', '#00c800'],
    ['metallic', 'Metalizado', '#c83c00'],
    ['chrome', 'Cromo', '#ff0000'],
  ]);
  assertEqual(channelsToColor(1, 300, -5), '#01ff00');
  assertDeepEqual(colorToChannels('#c83c0a'), [200, 60, 10]);
  assertThrows(() => colorToChannels('red'));
  assertEqual(finishIdFor('l3'), 'f-l3');
});

test('finishes: finishLayerFor por tipo pasa validateLayerProps', () => {
  const colors = ['#112233', '#445566', '#778899'];
  const cases = [
    ['fill', { color: '#112233' }, 'fill'],
    ['pattern', { index: 2, colors }, 'fill'],
    ['rect', rectAt(1, 2, 3, 4).props, 'rect'],
    ['ellipse', { cx: 1, cy: 2, rx: 3, ry: 4, rotation: 0, color: '#112233' }, 'ellipse'],
    ['text', {
      text: '7', font: 'Arial', size: 40, weight: 700, x: 1, y: 2, rotation: 180, color: '#112233', align: 'center',
    }, 'text'],
    ['stripes', { angle: 0, width: 10, gap: 5, offset: 0, colors }, 'stripes'],
    ['gradient', {
      x0: 0, y0: 0, x1: 9, y1: 9, stops: [{ offset: 0, color: '#112233' }, { offset: 1, color: '#445566' }],
    }, 'gradient'],
  ];
  for (const [type, props, expected] of cases) {
    const paint = { ...layerOf(type, props, true), id: 'l3' };
    const before = JSON.stringify(paint);
    const layer = finishLayerFor(paint, '#c83c00');
    assertEqual(layer.id, 'f-l3', type);
    assertEqual(layer.type, expected, type);
    assertEqual(layer.mirror, true, type);
    validateLayerProps(layer.type, layer.props, new Map());
    const used = [layer.props.color, ...(layer.props.colors ?? []), ...(layer.props.stops ?? []).map((s) => s.color)]
      .filter(Boolean);
    assert(used.length > 0 && used.every((c) => c === '#c83c00'), `colores de ${type}`);
    assertEqual(JSON.stringify(paint), before, 'la capa de pintura no cambia');
  }
  assertEqual(finishLayerFor(layerOf('image', { asset: 'a1' }), '#c83c00'), null);
  assertEqual(finishLayerFor(layerOf('raster', { asset: 'a1' }), '#c83c00'), null);
});

test('finishes: tintImage conserva el alfa y pone el color plano', () => {
  const source = document.createElement('canvas');
  source.width = 4;
  source.height = 2;
  const ctx = source.getContext('2d');
  ctx.fillStyle = '#123456';
  ctx.fillRect(0, 0, 2, 2);
  const out = tintImage(source, '#ff0000');
  assertEqual(out.width, 4);
  assertEqual(out.height, 2);
  const read = (x) => Array.from(out.getContext('2d').getImageData(x, 0, 1, 1).data);
  assertDeepEqual(read(0), [255, 0, 0, 255]);
  assertEqual(read(3)[3], 0);
});

// ---------------------------------------------------------------- huecos y centrado

function imageWith(side, rects) {
  const data = new Uint8ClampedArray(side * side * 4);
  for (const [x, y, w, h] of rects) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) data[(j * side + i) * 4 + 3] = 255;
    }
  }
  return { width: side, height: side, data };
}

test('guide-slots: findSlots da los huecos en píxeles de plantilla, mayor primero', () => {
  const image = imageWith(512, [[10, 20, 20, 10], [100, 400, 40, 30], [300, 300, 2, 2]]);
  assertDeepEqual(findSlots(image, 2048), [
    { x: 400, y: 1600, w: 160, h: 120 },
    { x: 40, y: 80, w: 80, h: 40 },
  ]);
  assertEqual(findSlots(image, 2048, { minArea: 1 }).length, 3);
  assertDeepEqual(findSlots(imageWith(16, []), 2048), []);
});

test('guide-slots: slotRotation gira el de arriba de una pareja reflejada', () => {
  const upper = { x: 400, y: 500, w: 200, h: 100 };
  const lower = { x: 400, y: 1900 - 100, w: 200, h: 100 }; // refleja upper respecto a y = 1200 (ver centros)
  const alone = { x: 1200, y: 100, w: 80, h: 80 };
  const slots = [upper, lower, alone];
  const c = (upper.y + upper.h / 2 + lower.y + lower.h / 2) / 2;
  assertEqual(slotRotation(upper, slots, c), 180);
  assertEqual(slotRotation(lower, slots, c), 0);
  assertEqual(slotRotation(alone, slots, c), 0);
  assertEqual(slotRotation(upper, slots, null), 0);
});

test('guide-slots: el hueco que cruza el eje de simetría gira 90 grados', () => {
  const nose = { x: 732, y: 1356, w: 144, h: 184 }; // Formula Vee: centrado en el eje
  const upper = { x: 1704, y: 940, w: 184, h: 144 };
  const lower = { x: 1704, y: 1812, w: 184, h: 144 };
  const slots = [upper, nose, lower];
  assertEqual(slotRotation(nose, slots, 1448), 90);
  assertEqual(slotRotation(nose, slots, 1440), 90); // cruza el eje aunque no esté centrado
  assertEqual(slotRotation(nose, slots, 1460), 90);
  assertEqual(slotRotation(upper, slots, 1448), 180);
  assertEqual(slotRotation(lower, slots, 1448), 0);
  assertEqual(slotRotation(nose, slots, null), 0);
});

test('align: centerPatch centra la caja, no el anclaje', () => {
  const rect = rectAt(100, 200, 400, 300);
  const boxOf = (layer) => layerBox(layer, { measureText, assets: new Map() });
  assertDeepEqual(centerPatch(rect, boxOf(rect), SIZE, 'x'), { x: 824, y: 200 });
  assertDeepEqual(centerPatch(rect, boxOf(rect), SIZE, 'y'), { x: 100, y: 874 });
  const text = layerOf('text', { x: 100, y: 200, rotation: 0 });
  const offCentre = () => ({ left: 0, right: 100, ascent: 20, descent: 20 });
  const box = layerBox(text, { measureText: offCentre, assets: new Map() });
  assertDeepEqual(centerPatch(text, box, SIZE, 'x'), { x: 974, y: 200 });
  assertEqual(centerPatch(layerOf('fill', { color: '#000000' }), null, SIZE, 'x'), null);
});

test('finish-actions: la copia teñida de una imagen hereda mirror y mirrorMode', () => {
  for (const [mode, expected] of [['espejo', 'espejo'], [undefined, 'legible']]) {
    const image = document.createElement('canvas');
    image.width = 4;
    image.height = 4;
    const assets = new Map([['a1', { image, name: 'logo.png', mime: 'image/png' }]]);
    const layer = {
      id: 'l1', type: 'image', name: 'Logo', visible: true, locked: false, opacity: 1, blend: 'source-over',
      mirror: true, props: { asset: 'a1', x: 0, y: 0, w: 4, h: 4, rotation: 0 },
    };
    if (mode !== undefined) layer.mirrorMode = mode;
    const store = createStore({ ...createEmptyDoc('mx52016'), layers: [layer], assets });
    const failures = [];
    createFinishActions(document.createElement('div'), {
      getStore: () => store,
      isReady: () => true,
      getSelected: () => null,
      dispatch: () => true,
      brushing: () => false,
      setBrushColor() {},
      say() {},
      fail: (message) => failures.push(message),
    }).apply(layer, 'matte');
    assertDeepEqual(failures, []);
    const copy = store.getState().doc.spec.layers[0];
    assert(copy, mode ?? 'legible');
    assertEqual(copy.type, 'image');
    assertEqual(copy.mirror, true);
    assertEqual(copy.mirrorMode, expected);
  }
});

test('finish-actions: la copia teñida hereda la silueta y no el tinte del logo', () => {
  const image = document.createElement('canvas');
  image.width = 4;
  image.height = 4;
  const ictx = image.getContext('2d');
  ictx.fillStyle = '#000000';
  ictx.fillRect(0, 0, 4, 4);
  ictx.clearRect(0, 0, 1, 1);
  const assets = new Map([['a1', { image, name: 'logo.png', mime: 'image/png' }]]);
  const layer = {
    id: 'l1', type: 'image', name: 'Logo', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: false, props: { asset: 'a1', x: 0, y: 0, w: 4, h: 4, rotation: 0, tint: '#ff0000' },
  };
  const store = createStore({ ...createEmptyDoc('mx52016'), layers: [layer], assets });
  const failures = [];
  createFinishActions(document.createElement('div'), {
    getStore: () => store,
    isReady: () => true,
    getSelected: () => null,
    dispatch: () => true,
    brushing: () => false,
    setBrushColor() {},
    say() {},
    fail: (message) => failures.push(message),
  }).apply(layer, 'matte');
  assertDeepEqual(failures, []);
  const copy = store.getState().doc.spec.layers[0];
  assert(copy, 'copia de acabado');
  assertEqual(copy.props.tint, null);
  const out = store.getState().doc.assets.get(copy.props.asset).image;
  const read = (x, y) => Array.from(out.getContext('2d').getImageData(x, y, 1, 1).data);
  assertDeepEqual(read(0, 0), [0, 0, 0, 0], 'la forma conserva la transparencia');
  assertDeepEqual(read(1, 1), [0, 200, 0, 255], 'el color es el del acabado mate');
});

test('finish-actions: si la capa no cabe no se crea el recurso teñido', () => {
  const image = document.createElement('canvas');
  image.width = 4;
  image.height = 4;
  const assets = new Map([['a1', { image, name: 'logo.png', mime: 'image/png' }]]);
  const picture = (id) => ({
    id, type: 'image', name: id, visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { asset: 'a1' },
  });
  const filler = Array.from({ length: 499 }, (_, i) => ({ ...picture(`x${i}`), type: 'fill', props: { color: '#000000' } }));
  const cases = [
    [picture('l1'), filler], // 500 capas
    [picture('l'.repeat(31)), []], // «f-<id>» no es un id válido
  ];
  for (const [layer, rest] of cases) {
    const store = createStore({ ...createEmptyDoc('mx52016'), layers: [layer, ...rest], assets });
    const failures = [];
    const said = [];
    createFinishActions(document.createElement('div'), {
      getStore: () => store,
      isReady: () => true,
      getSelected: () => null,
      dispatch: () => true,
      brushing: () => false,
      setBrushColor() {},
      say: (message) => said.push(message),
      fail: (message) => failures.push(message),
    }).apply(layer, 'matte');
    assertEqual(failures.length, 1);
    assertEqual(said.length, 0);
    assertEqual(store.getState().doc.assets.size, 1);
    assertEqual(store.getState().doc.spec.layers.length, 0);
  }
});
