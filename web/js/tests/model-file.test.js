// Pruebas de web/js/io/model-file.js: lectura de .glb, .gltf + .bin y .obj, y saneado del GLB.

import {
  test, assert, assertEqual, assertDeepEqual,
} from './runner.js';
import {
  MODEL_LIMITS, readModelFiles, sanitizeGlb, checkModelRecordBytes,
} from '../io/model-file.js';

const BIN_LENGTH = 66;
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

function triangleBin() {
  const bin = new Uint8Array(BIN_LENGTH);
  for (let i = 0; i < bin.length; i++) bin[i] = (i * 7 + 3) & 0xff;
  return bin;
}

function baseJson() {
  return {
    asset: { version: '2.0', generator: 'prueba' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'triangulo' }],
    meshes: [{
      name: 'triangulo',
      primitives: [{
        attributes: { POSITION: 0, TEXCOORD_0: 1 },
        indices: 2,
        material: 0,
      }],
    }],
    materials: [{
      name: 'pintura',
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        baseColorTexture: { index: 0 },
        metallicRoughnessTexture: { index: 0 },
      },
      normalTexture: { index: 0 },
      occlusionTexture: { index: 0 },
      emissiveTexture: { index: 0 },
      extensions: { KHR_materials_unlit: {} },
      extras: { paintable: true },
    }],
    textures: [{ source: 0, sampler: 0 }],
    images: [{ uri: 'textura.png' }],
    samplers: [{}],
    extensionsUsed: ['KHR_texture_transform', 'KHR_materials_unlit', 'KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 24, target: 34962 },
      { buffer: 0, byteOffset: 60, byteLength: 6, target: 34963 },
    ],
    buffers: [{ byteLength: BIN_LENGTH }],
  };
}

function align4(n) {
  const rem = n % 4;
  return rem === 0 ? n : n + (4 - rem);
}

function makeGlb(json, bin, opt = {}) {
  const binBytes = bin ?? new Uint8Array(0);
  const jsonBytes = new TextEncoder().encode(typeof json === 'string' ? json : JSON.stringify(json));
  const jsonPad = align4(jsonBytes.length) - jsonBytes.length;
  const jsonLen = jsonBytes.length + jsonPad;
  const binLen = align4(binBytes.length);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, opt.magic ?? GLB_MAGIC, true);
  view.setUint32(4, opt.version ?? 2, true);
  view.setUint32(8, opt.length ?? total, true);
  view.setUint32(12, opt.jsonChunkLength ?? jsonLen, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  for (let i = 20 + jsonBytes.length; i < 20 + jsonLen; i++) out[i] = 0x20;
  const binStart = 20 + jsonLen;
  view.setUint32(binStart, binLen, true);
  view.setUint32(binStart + 4, CHUNK_BIN, true);
  out.set(binBytes, binStart + 8);
  return out;
}

function glbParts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLength)));
  const binStart = 20 + jsonLength;
  const binLength = view.getUint32(binStart, true);
  return { json, bin: bytes.subarray(binStart + 8, binStart + 8 + binLength) };
}

function gltfBase(uri, bin = triangleBin()) {
  const json = baseJson();
  json.buffers = [{ byteLength: bin.length, uri }];
  return json;
}

function toBase64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function checkInvalid(label, fn) {
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  assert(error !== undefined, `${label}: no lanzó ningún error`);
  assertEqual(error.code, 'model_invalid', `${label}: código`);
  return error;
}

async function checkRejects(label, fn) {
  let error;
  let rejected = false;
  try {
    await fn();
  } catch (e) {
    rejected = true;
    error = e;
  }
  assert(rejected, `${label}: no rechazó`);
  assertEqual(error.code, 'model_invalid', `${label}: código`);
  return error;
}

test('model-file: sanitizeGlb acepta un GLB válido y es idempotente', () => {
  const glb = makeGlb(baseJson(), triangleBin());
  const clean = sanitizeGlb(glb);
  assert(clean instanceof Uint8Array, 'devuelve un Uint8Array');
  const parts = glbParts(clean);
  assertEqual(parts.json.asset.version, '2.0');
  assertDeepEqual(parts.bin.subarray(0, BIN_LENGTH), triangleBin(), 'conserva el BIN');
  const again = sanitizeGlb(clean);
  assertDeepEqual(again, clean, 'sanear dos veces da lo mismo');
});

test('model-file: sanitizeGlb quita imágenes, texturas y referencias de materiales y conserva extras', () => {
  const json = baseJson();
  json.nodes[0].skin = 0;
  json.nodes[0].camera = 0;
  json.animations = [];
  json.skins = [];
  json.cameras = [];
  const clean = sanitizeGlb(makeGlb(json, triangleBin()));
  const out = glbParts(clean).json;

  for (const key of ['images', 'textures', 'samplers', 'animations', 'skins', 'cameras']) {
    assert(!(key in out), `debe borrar ${key}`);
  }
  assert(!('skin' in out.nodes[0]), 'debe borrar skin de los nodos');
  assert(!('camera' in out.nodes[0]), 'debe borrar camera de los nodos');

  const material = out.materials[0];
  assertEqual(material.name, 'pintura');
  assertDeepEqual(material.extras, { paintable: true });
  assertDeepEqual(material.pbrMetallicRoughness.baseColorFactor, [1, 1, 1, 1]);
  assert(!('baseColorTexture' in material.pbrMetallicRoughness), 'sin baseColorTexture');
  assert(!('metallicRoughnessTexture' in material.pbrMetallicRoughness), 'sin metallicRoughnessTexture');
  for (const key of ['normalTexture', 'occlusionTexture', 'emissiveTexture', 'extensions']) {
    assert(!(key in material), `el material no debe tener ${key}`);
  }
  assertDeepEqual(out.extensionsUsed, ['KHR_mesh_quantization']);
  assertDeepEqual(out.extensionsRequired, ['KHR_mesh_quantization']);
});

test('model-file: sanitizeGlb borra las listas de extensiones cuando quedan vacías', () => {
  const json = baseJson();
  json.extensionsUsed = ['KHR_texture_basisu', 'KHR_materials_unlit', 'EXT_texture_webp'];
  json.extensionsRequired = ['KHR_texture_transform'];
  const out = glbParts(sanitizeGlb(makeGlb(json, triangleBin()))).json;
  assert(!('extensionsUsed' in out), 'extensionsUsed vacía se borra');
  assert(!('extensionsRequired' in out), 'extensionsRequired vacía se borra');
});

test('model-file: sanitizeGlb rechaza GLB dañados, extensiones y geometría inválida', () => {
  const bin = triangleBin();
  const good = makeGlb(baseJson(), bin);
  checkInvalid('magia mala', () => sanitizeGlb(makeGlb(baseJson(), bin, { magic: 0x12345678 })));
  checkInvalid('versión distinta', () => sanitizeGlb(makeGlb(baseJson(), bin, { version: 1 })));
  checkInvalid('longitud distinta', () => sanitizeGlb(makeGlb(baseJson(), bin, { length: good.length + 4 })));
  checkInvalid('JSON por encima del límite', () => sanitizeGlb(makeGlb(baseJson(), bin, {
    jsonChunkLength: MODEL_LIMITS.json + 4,
  })));
  checkInvalid('cortado', () => sanitizeGlb(good.subarray(0, good.length - 5)));

  const withUri = baseJson();
  withUri.buffers[0].uri = 'modelo.bin';
  const uriError = checkInvalid('buffer con uri', () => sanitizeGlb(makeGlb(withUri, bin)));
  assertEqual(uriError.message, 'El .glb apunta a ficheros de fuera; expórtalo con todo dentro.');

  const badAccessor = baseJson();
  badAccessor.accessors[0].count = 4;
  checkInvalid('accessor fuera del bufferView', () => sanitizeGlb(makeGlb(badAccessor, bin)));

  const sparse = baseJson();
  sparse.accessors[0].sparse = { count: 1 };
  const sparseError = checkInvalid('accessor sparse', () => sanitizeGlb(makeGlb(sparse, bin)));
  assert(sparseError.message.includes('no se puede abrir'), 'el error de sparse debe decirlo');

  const draco = baseJson();
  draco.extensionsRequired = ['KHR_draco_mesh_compression'];
  const dracoError = checkInvalid('Draco requerido', () => sanitizeGlb(makeGlb(draco, bin)));
  assertEqual(dracoError.message,
    'El modelo está comprimido (Draco o meshopt) y no se puede abrir. Expórtalo sin compresión.');

  const unknownExt = baseJson();
  unknownExt.extensionsRequired = ['VENDOR_prueba'];
  const extError = checkInvalid('extensión desconocida', () => sanitizeGlb(makeGlb(unknownExt, bin)));
  assert(extError.message.includes('VENDOR_prueba'), 'el error nombra la extensión');

  const noUV = baseJson();
  delete noUV.meshes[0].primitives[0].attributes.TEXCOORD_0;
  const uvError = checkInvalid('sin TEXCOORD_0', () => sanitizeGlb(makeGlb(noUV, bin)));
  assertEqual(uvError.message, 'El modelo no tiene coordenadas UV: no se puede pintar.');

  const badVersion = baseJson();
  badVersion.asset.version = '1.0';
  checkInvalid('asset.version distinta', () => sanitizeGlb(makeGlb(badVersion, bin)));
});

test('model-file: readModelFiles convierte .gltf + .bin en un GLB válido', async () => {
  const bin = triangleBin();
  const result = await readModelFiles([
    new File([JSON.stringify(gltfBase('a.bin'))], 'model.gltf'),
    new File([bin], 'a.bin'),
  ]);
  assertEqual(result.name, 'model.gltf');
  assertEqual(result.format, 'glb');
  const parts = glbParts(result.bytes);
  assertDeepEqual(parts.json.buffers, [{ byteLength: 68 }]);
  assert(!('uri' in parts.json.buffers[0]), 'el buffer no lleva uri');
  for (const view of parts.json.bufferViews) assertEqual(view.buffer, 0, 'todos los bufferViews apuntan al buffer 0');
  assertEqual(parts.json.bufferViews[0].byteOffset, 0);
  assertDeepEqual(parts.bin.subarray(0, BIN_LENGTH), bin, 'el BIN conserva los datos');
  sanitizeGlb(result.bytes);
});

test('model-file: readModelFiles alinea varios buffers de un .gltf', async () => {
  const positions = new Uint8Array(38);
  for (let i = 0; i < 36; i++) positions[i] = (i * 7 + 1) & 0xff;
  const texcoords = new Uint8Array(24);
  for (let i = 0; i < 24; i++) texcoords[i] = (i * 5 + 3) & 0xff;

  const json = baseJson();
  json.meshes[0].primitives[0].attributes = { POSITION: 0, TEXCOORD_0: 1 };
  delete json.meshes[0].primitives[0].indices;
  json.accessors = [json.accessors[0], json.accessors[1]];
  json.bufferViews = [
    { buffer: 0, byteOffset: 0, byteLength: 36 },
    { buffer: 1, byteOffset: 0, byteLength: 24 },
  ];
  json.buffers = [
    { byteLength: positions.length, uri: 'pos.bin' },
    { byteLength: texcoords.length, uri: 'uv.bin' },
  ];

  const result = await readModelFiles([
    new File([JSON.stringify(json)], 'split.gltf'),
    new File([positions], 'pos.bin'),
    new File([texcoords], 'uv.bin'),
  ]);
  const parts = glbParts(result.bytes);
  assertDeepEqual(parts.json.buffers, [{ byteLength: 64 }]);
  assertEqual(parts.json.bufferViews[0].buffer, 0);
  assertEqual(parts.json.bufferViews[0].byteOffset, 0);
  assertEqual(parts.json.bufferViews[1].buffer, 0);
  assertEqual(parts.json.bufferViews[1].byteOffset, 40);
  assertDeepEqual(parts.bin.subarray(0, 38), positions);
  assertEqual(parts.bin[38], 0, 'relleno a cero entre buffers');
  assertEqual(parts.bin[39], 0, 'relleno a cero entre buffers');
  assertDeepEqual(parts.bin.subarray(40, 64), texcoords);
});

test('model-file: readModelFiles rechaza .gltf sin su .bin o con uri peligrosa', async () => {
  const missing = await checkRejects('falta el .bin', () => readModelFiles([
    new File([JSON.stringify(gltfBase('a.bin'))], 'model.gltf'),
  ]));
  assertEqual(missing.message, 'Falta el fichero a.bin del modelo.');

  const unsafe = await checkRejects('uri con ..', () => readModelFiles([
    new File([JSON.stringify(gltfBase('../a.bin'))], 'model.gltf'),
    new File([triangleBin()], 'a.bin'),
  ]));
  assertEqual(unsafe.message, 'Falta el fichero ../a.bin del modelo.');

  const absolute = await checkRejects('uri con barra', () => readModelFiles([
    new File([JSON.stringify(gltfBase('/a.bin'))], 'model.gltf'),
    new File([triangleBin()], 'a.bin'),
  ]));
  assertEqual(absolute.message, 'Falta el fichero /a.bin del modelo.');

  const badJson = await checkRejects('gltf no JSON', () => readModelFiles([
    new File(['{ esto no es json'], 'model.gltf'),
  ]));
  assert(badJson.message.length > 0, 'mensaje claro');
});

test('model-file: readModelFiles acepta buffers data: base64 en un .gltf', async () => {
  const bin = triangleBin();
  const b64 = toBase64(bin);
  for (const prefix of [
    'data:application/octet-stream;base64,',
    'data:application/gltf-buffer;base64,',
  ]) {
    const result = await readModelFiles([
      new File([JSON.stringify(gltfBase(prefix + b64, bin))], 'incrustado.gltf'),
    ]);
    assertEqual(result.name, 'incrustado.gltf');
    assertEqual(result.format, 'glb');
    const parts = glbParts(result.bytes);
    assertDeepEqual(parts.bin.subarray(0, BIN_LENGTH), bin);
  }
  const badBase64 = await checkRejects('base64 mala', () => readModelFiles([
    new File([JSON.stringify(gltfBase('data:application/octet-stream;base64,@@@', bin))], 'malo.gltf'),
  ]));
  assert(badBase64.message.length > 0, 'mensaje claro');
});

test('model-file: readModelFiles acepta un .obj UTF-8 y rechaza bytes nulos o dañados', async () => {
  const text = 'v 0 0 0\nvt 0 0\nf 1/1\n';
  const result = await readModelFiles([new File([text], 'coche.obj')]);
  assertEqual(result.name, 'coche.obj');
  assertEqual(result.format, 'obj');
  assertDeepEqual(result.bytes, new TextEncoder().encode(text));

  await checkRejects('utf8 malo', () => readModelFiles([
    new File([Uint8Array.from([0x76, 0x20, 0xff, 0xfe])], 'malo.obj'),
  ]));
  await checkRejects('byte nulo', () => readModelFiles([
    new File([Uint8Array.from([0x76, 0x20, 0x30, 0x00])], 'nulo.obj'),
  ]));
});

test('model-file: readModelFiles rechaza dos modelos, ninguno o ficheros demasiado grandes sin leerlos', async () => {
  const twoModels = await checkRejects('dos modelos', () => readModelFiles([
    new File(['v 0 0 0\n'], 'a.obj'),
    new File([JSON.stringify(baseJson())], 'b.gltf'),
  ]));
  assertEqual(twoModels.message, 'Elige un solo modelo: un .glb, un .gltf (con su .bin) o un .obj.');

  const none = await checkRejects('ningún modelo', () => readModelFiles([new File(['hola'], 'notas.txt')]));
  assertEqual(none.message, 'Elige un solo modelo: un .glb, un .gltf (con su .bin) o un .obj.');
  await checkRejects('sin ficheros', () => readModelFiles([]));

  let read = false;
  const fakeBig = {
    name: 'a.glb',
    size: 65 << 20,
    arrayBuffer() {
      read = true;
      return Promise.resolve(new ArrayBuffer(0));
    },
  };
  await checkRejects('65 MB', () => readModelFiles([fakeBig]));
  assert(!read, 'no debe llamar a arrayBuffer si el fichero pasa del límite');

  let readTotal = 0;
  const half1 = {
    name: 'a.glb',
    size: 50 << 20,
    arrayBuffer() {
      readTotal += 1;
      return Promise.resolve(new ArrayBuffer(0));
    },
  };
  const half2 = {
    name: 'b.bin',
    size: 50 << 20,
    arrayBuffer() {
      readTotal += 1;
      return Promise.resolve(new ArrayBuffer(0));
    },
  };
  await checkRejects('más de 96 MB en total', () => readModelFiles([half1, half2]));
  assertEqual(readTotal, 0, 'no debe leer nada si la suma pasa del límite');
});

test('model-file: checkModelRecordBytes revalida glb y obj y rechaza otros formatos', () => {
  const glb = makeGlb(baseJson(), triangleBin());
  checkModelRecordBytes('glb', glb);
  checkModelRecordBytes('glb', sanitizeGlb(glb));
  checkModelRecordBytes('obj', new TextEncoder().encode('v 0 0 0\n'));

  checkInvalid('glb roto', () => checkModelRecordBytes('glb', new Uint8Array(12)));
  checkInvalid('glb con uri', () => {
    const json = baseJson();
    json.buffers[0].uri = 'a.bin';
    return checkModelRecordBytes('glb', makeGlb(json, triangleBin()));
  });
  checkInvalid('obj nulo', () => checkModelRecordBytes('obj', Uint8Array.from([0x76, 0x00])));
  checkInvalid('obj utf8 malo', () => checkModelRecordBytes('obj', Uint8Array.from([0xff, 0xfe])));
  const formatError = checkInvalid('formato desconocido', () => checkModelRecordBytes('fbx', new Uint8Array(0)));
  assert(formatError.message.length > 0, 'mensaje claro');
});

test('model-file: sanitizeGlb rechaza accessors sin bufferView, con count gigante o atributos incoherentes', () => {
  const bin = triangleBin();

  const noView = baseJson();
  delete noView.accessors[1].bufferView;
  noView.accessors[1].count = 2_000_000_000;
  const noViewError = checkInvalid('accessor sin bufferView', () => sanitizeGlb(makeGlb(noView, bin)));
  assert(noViewError.message.includes('bufferView'), 'el error debe nombrar bufferView');

  const giantIndices = baseJson();
  giantIndices.accessors[2].count = 60_000_000;
  checkInvalid('indices con count gigante', () => sanitizeGlb(makeGlb(giantIndices, bin)));

  const mismatch = baseJson();
  mismatch.accessors[1].count = 2;
  const mismatchError = checkInvalid('TEXCOORD_0 con count distinto', () => sanitizeGlb(makeGlb(mismatch, bin)));
  assert(mismatchError.message.includes('vértices'), 'el error debe hablar del número de vértices');

  const badPosition = baseJson();
  badPosition.accessors[0].type = 'VEC2';
  checkInvalid('POSITION que no es VEC3', () => sanitizeGlb(makeGlb(badPosition, bin)));

  const badPositionType = baseJson();
  badPositionType.accessors[0].componentType = 5123;
  checkInvalid('POSITION que no es float', () => sanitizeGlb(makeGlb(badPositionType, bin)));

  const badUvType = baseJson();
  badUvType.accessors[1].type = 'VEC3';
  checkInvalid('TEXCOORD_0 que no es VEC2', () => sanitizeGlb(makeGlb(badUvType, bin)));

  const badIndexType = baseJson();
  badIndexType.accessors[2].componentType = 5126;
  checkInvalid('indices con componentType float', () => sanitizeGlb(makeGlb(badIndexType, bin)));

  const badIndexShape = baseJson();
  badIndexShape.accessors[2].type = 'VEC2';
  checkInvalid('indices que no son SCALAR', () => sanitizeGlb(makeGlb(badIndexShape, bin)));
});

test('model-file: sanitizeGlb acota nodos, accessors, mallas y primitivas', () => {
  const bin = triangleBin();

  const manyNodes = baseJson();
  manyNodes.nodes = Array.from({ length: 10001 }, () => ({}));
  checkInvalid('más de 10 000 nodos', () => sanitizeGlb(makeGlb(manyNodes, bin)));

  const manyAccessors = baseJson();
  const view = manyAccessors.bufferViews[0];
  manyAccessors.accessors = Array.from({ length: 10001 }, () => ({
    bufferView: 0, componentType: 5121, count: 1, type: 'SCALAR',
  }));
  // El accessor 0 ya no es VEC3/5126; se rechaza por el tope antes de mirar primitivas.
  assert(view !== null, 'la vista existe');
  checkInvalid('más de 10 000 accessors', () => sanitizeGlb(makeGlb(manyAccessors, bin)));

  const manyMeshes = baseJson();
  manyMeshes.meshes = Array.from({ length: 4097 }, () => ({ primitives: [] }));
  checkInvalid('más de 4 096 mallas', () => sanitizeGlb(makeGlb(manyMeshes, bin)));

  const manyPrimitives = baseJson();
  const primitive = baseJson().meshes[0].primitives[0];
  manyPrimitives.meshes[0].primitives = Array.from({ length: 16385 }, () => ({ ...primitive }));
  checkInvalid('más de 16 384 primitivas', () => sanitizeGlb(makeGlb(manyPrimitives, bin)));
});

test('model-file: sanitizeGlb rechaza miles de accessors sobre el mismo bufferView sin reservar memoria', () => {
  const bin = new Uint8Array(60_000);
  const json = baseJson();
  json.buffers = [{ byteLength: bin.length }];
  json.bufferViews = [{ buffer: 0, byteOffset: 0, byteLength: bin.length }];
  const accessors = [
    { bufferView: 0, componentType: 5126, count: 5_000, type: 'VEC3' },
    { bufferView: 0, componentType: 5126, count: 5_000, type: 'VEC2' },
    { bufferView: 0, componentType: 5123, count: 5_000, type: 'SCALAR' },
  ];
  for (let i = accessors.length; i < 5_000; i++) {
    accessors.push({ bufferView: 0, componentType: 5126, count: 5_000, type: 'VEC3' });
  }
  json.accessors = accessors;
  const glb = makeGlb(json, bin);
  const start = performance.now();
  const error = checkInvalid('5 000 accessors sobre el mismo bufferView', () => sanitizeGlb(glb));
  const elapsed = performance.now() - start;
  assert(elapsed < 500, `el rechazo tardó ${elapsed.toFixed(0)} ms`);
  assert(error.message.includes('datos'), 'el error debe hablar de demasiados datos');
});

test('model-file: sanitizeGlb limita los bytes copiados de los bufferViews y su número', () => {
  const bin = new Uint8Array(60_000);
  const json = baseJson();
  json.buffers = [{ byteLength: bin.length }];
  json.bufferViews = Array.from({ length: 5 }, () => ({
    buffer: 0, byteOffset: 0, byteLength: bin.length,
  }));
  json.accessors = [
    { bufferView: 0, componentType: 5126, count: 5_000, type: 'VEC3' },
    { bufferView: 1, componentType: 5126, count: 5_000, type: 'VEC2' },
    { bufferView: 2, componentType: 5123, count: 5_000, type: 'SCALAR' },
    { bufferView: 3, componentType: 5126, count: 5_000, type: 'VEC3' },
    { bufferView: 4, componentType: 5126, count: 5_000, type: 'VEC3' },
  ];
  const error = checkInvalid('5 bufferViews solapados', () => sanitizeGlb(makeGlb(json, bin)));
  assert(error.message.includes('bufferViews'), 'el error debe nombrar los bufferViews');

  const manyViews = baseJson();
  manyViews.bufferViews = Array.from({ length: 10_001 }, () => ({
    buffer: 0, byteOffset: 0, byteLength: 0,
  }));
  const manyError = checkInvalid('más de 10 000 bufferViews', () => sanitizeGlb(makeGlb(manyViews, triangleBin())));
  assert(manyError.message.includes('bufferViews'), 'el error de tope debe nombrar los bufferViews');
});

test('model-file: sanitizeGlb borra targets y weights y solo acepta mode 4', () => {
  const json = baseJson();
  json.nodes[0].weights = [0.5];
  json.meshes[0].weights = [0.5];
  json.meshes[0].primitives[0].targets = [{ POSITION: 0 }, { POSITION: 1 }];
  json.meshes[0].primitives[0].mode = 4;
  const out = glbParts(sanitizeGlb(makeGlb(json, triangleBin()))).json;
  assert(!('weights' in out.meshes[0]), 'sin weights en la malla');
  assert(!('weights' in out.nodes[0]), 'sin weights en el nodo');
  assert(!('targets' in out.meshes[0].primitives[0]), 'sin targets en la primitiva');
  assertEqual(out.meshes[0].primitives[0].mode, 4);

  for (const mode of [0, 1, 2, 3, 5, 6]) {
    const bad = baseJson();
    bad.meshes[0].primitives[0].mode = mode;
    checkInvalid(`mode ${mode}`, () => sanitizeGlb(makeGlb(bad, triangleBin())));
  }
});

test('model-file: sanitizeGlb borra extensions de la raíz, escenas, nodos, mallas, primitivas, accessors, vistas y buffers', () => {
  const json = baseJson();
  json.extensions = { KHR_lights_punctual: { lights: [] } };
  json.scenes[0].extensions = { KHR_lights_punctual: { lights: [0] } };
  json.nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: {} } };
  json.meshes[0].extensions = { TEST_mesh: {} };
  json.meshes[0].primitives[0].extensions = { TEST_primitive: {} };
  json.accessors[0].extensions = { TEST_accessor: {} };
  json.bufferViews[0].extensions = { TEST_view: {} };
  json.buffers[0].extensions = { TEST_buffer: {} };
  json.extensionsUsed = ['KHR_lights_punctual', 'EXT_mesh_gpu_instancing', 'KHR_mesh_quantization'];
  const out = glbParts(sanitizeGlb(makeGlb(json, triangleBin()))).json;

  assert(!('extensions' in out), 'sin extensions en la raíz');
  assert(!('extensions' in out.scenes[0]), 'sin extensions en la escena');
  assert(!('extensions' in out.nodes[0]), 'sin extensions en el nodo');
  assert(!('extensions' in out.meshes[0]), 'sin extensions en la malla');
  assert(!('extensions' in out.meshes[0].primitives[0]), 'sin extensions en la primitiva');
  assert(!('extensions' in out.accessors[0]), 'sin extensions en el accessor');
  assert(!('extensions' in out.bufferViews[0]), 'sin extensions en el bufferView');
  assert(!('extensions' in out.buffers[0]), 'sin extensions en el buffer');
  assert(!('extensions' in out.materials[0]), 'sin extensions en el material');
  assertDeepEqual(out.extensionsUsed, ['KHR_mesh_quantization']);
});

test('model-file: sanitizeGlb rechaza Draco o meshopt aunque solo vayan en extensionsUsed', () => {
  const compressed = 'El modelo está comprimido (Draco o meshopt) y no se puede abrir. Expórtalo sin compresión.';
  for (const ext of ['KHR_draco_mesh_compression', 'EXT_meshopt_compression']) {
    const json = baseJson();
    json.extensionsUsed = [ext, 'KHR_mesh_quantization'];
    delete json.extensionsRequired;
    const error = checkInvalid(`solo en used: ${ext}`, () => sanitizeGlb(makeGlb(json, triangleBin())));
    assertEqual(error.message, compressed);
  }
});

test('model-file: sanitizeGlb limita a 64 materiales y 200 caracteres por nombre', () => {
  const many = baseJson();
  many.materials = Array.from({ length: 65 }, (_, i) => ({ name: `m${i}` }));
  const manyError = checkInvalid('65 materiales', () => sanitizeGlb(makeGlb(many, triangleBin())));
  assert(manyError.message.includes('64'), 'el error debe mencionar 64 materiales');

  const longName = baseJson();
  longName.materials[0].name = 'x'.repeat(201);
  const longError = checkInvalid('nombre de 201 caracteres', () => sanitizeGlb(makeGlb(longName, triangleBin())));
  assert(longError.message.includes('200'), 'el error debe mencionar 200 caracteres');

  const ok = baseJson();
  ok.materials = Array.from({ length: 64 }, (_, i) => ({ name: i === 0 ? 'x'.repeat(200) : `m${i}` }));
  sanitizeGlb(makeGlb(ok, triangleBin()));
});

test('model-file: readModelFiles rechaza OBJ hostiles en menos de 100 ms', async () => {
  const manyTokens = new File([`f ${'1 '.repeat(3_000_000)}`], 'cara.obj');
  let start = performance.now();
  await checkRejects('cara de 3 M de tokens', () => readModelFiles([manyTokens]));
  let elapsed = performance.now() - start;
  assert(elapsed < 100, `la cara de 3 M de tokens tardó ${elapsed.toFixed(0)} ms`);

  const garbage = new File(['x\n'.repeat(5_000_000)], 'basura.obj');
  start = performance.now();
  await checkRejects('5 M de líneas basura', () => readModelFiles([garbage]));
  elapsed = performance.now() - start;
  assert(elapsed < 100, `las 5 M de líneas basura tardaron ${elapsed.toFixed(0)} ms`);
});

test('model-file: readModelFiles valida instrucciones, triángulos y materiales del .obj', async () => {
  await checkRejects('línea l', () => readModelFiles([new File(['v 0 0 0\nl 1 2\n'], 'linea.obj')]));
  await checkRejects('línea p', () => readModelFiles([new File(['v 0 0 0\np 1\n'], 'puntos.obj')]));
  await checkRejects('instrucción desconocida', () => readModelFiles([new File(['vx 0 0 0\n'], 'rara.obj')]));

  let manyMaterials = '';
  for (let i = 0; i < 65; i++) manyMaterials += `usemtl m${i}\nv 0 0 0\nf 1 1 1\n`;
  const matError = await checkRejects('65 materiales distintos', () => readModelFiles([
    new File([manyMaterials], 'materiales.obj'),
  ]));
  assert(matError.message.includes('64'), 'el error debe mencionar 64 materiales');

  const longName = `usemtl ${'x'.repeat(201)}\nv 0 0 0\nf 1 1 1\n`;
  const nameError = await checkRejects('nombre de material de 201 caracteres', () => readModelFiles([
    new File([longName], 'nombre.obj'),
  ]));
  assert(nameError.message.includes('200'), 'el error debe mencionar 200 caracteres');

  // 1003 caras de 1000 tokens: 998 triángulos cada una, más de 1 millón en total.
  const face = `f ${'1 '.repeat(1000)}\n`;
  await checkRejects('más de 1 M de triángulos', () => readModelFiles([
    new File(['v 0 0 0\n' + face.repeat(1003)], 'triangulos.obj'),
  ]));
});

test('model-file: readModelFiles rechaza .gltf de más de 8 MB sin leerlo y GLB montado de más de 64 MB', async () => {
  let read = false;
  const bigGltf = {
    name: 'grande.gltf',
    size: (8 << 20) + 1,
    arrayBuffer() {
      read = true;
      return Promise.resolve(new ArrayBuffer(0));
    },
  };
  const sizeError = await checkRejects('.gltf de más de 8 MB', () => readModelFiles([bigGltf]));
  assertEqual(sizeError.message, 'El fichero .gltf ocupa más de 8 MB y no se puede abrir.');
  assert(!read, 'no debe leer el .gltf que pasa de 8 MB');

  const mounted = gltfBase('a.bin');
  mounted.buffers = [{ byteLength: 64 << 20, uri: 'a.bin' }];
  const mountedError = await checkRejects('GLB montado de más de 64 MB', () => readModelFiles([
    new File([JSON.stringify(mounted)], 'enorme.gltf'),
  ]));
  assertEqual(mountedError.message, 'El modelo ocupa más de 64 MB.');
});
