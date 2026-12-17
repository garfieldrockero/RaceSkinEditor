// Pruebas de web/js/io/model-store.js: modelos 3D importados en IndexedDB.

import { test, assert, assertEqual, assertDeepEqual, assertRejects } from './runner.js';
import { openModelStore } from '../io/model-store.js';
import { MODEL_LIMITS } from '../io/model-file.js';

// ---------------------------------------------------------------- utilidades

let dbCounter = 0;

function uniqueDbName() {
  dbCounter += 1;
  return `test-model-store-${Date.now()}-${dbCounter}`;
}

function glbFixture() {
  // Cubo mínimo: un triángulo con POSITION y TEXCOORD_0 (exigidos por sanitizeGlb).
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
  const bin = new Uint8Array(positions.byteLength + uvs.byteLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(uvs.buffer), positions.byteLength);
  const json = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: uvs.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 } }] }],
  };
  return { json, bin };
}

function packFixtureGlb(json, bin) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(jsonBytes.length / 4) * 4;
  const binLength = Math.ceil(bin.length / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  const jsonChunk = new Uint8Array(buffer, 20, jsonLength);
  jsonChunk.set(jsonBytes);
  jsonChunk.fill(0x20, jsonBytes.length);
  const binOffset = 20 + jsonLength;
  view.setUint32(binOffset, binLength, true);
  view.setUint32(binOffset + 4, 0x004e4942, true); // "BIN\0"
  new Uint8Array(buffer, binOffset + 8, binLength).set(bin);
  return buffer;
}

function glbBytes() {
  const { json, bin } = glbFixture();
  return packFixtureGlb(json, bin);
}

function readGlbJson(buffer) {
  const view = new DataView(buffer);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, 20, jsonLength)));
}

function objBytes() {
  const text = 'o cubo\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
  return new TextEncoder().encode(text).buffer;
}

function makeRecord(overrides = {}) {
  return {
    key: 'mx52016',
    name: 'model.glb',
    format: 'glb',
    bytes: glbBytes(),
    paint: ['carBodyTexPtr'],
    parts: null,
    savedAt: 1700000000000,
    ...overrides,
  };
}

/** Conexión directa a IndexedDB para escribir o leer registros a mano en las pruebas. */
function rawOpen(dbName) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function rawPut(db, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('models', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('transacción abortada'));
    tx.onerror = () => reject(tx.error ?? new Error('error de transacción'));
    tx.objectStore('models').put(record);
  });
}

function rawGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('models', 'readonly');
    const request = tx.objectStore('models').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function rawKeys(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('models', 'readonly').objectStore('models').getAllKeys();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function deleteDb(dbName) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(`la base ${dbName} sigue abierta`));
  });
}

// ---------------------------------------------------------------- pruebas

test('model-store: guardar y leer devuelve los mismos bytes, paint y parts', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  try {
    const bytes = glbBytes();
    const paint = ['carBodyTexPtr', 'chassis'];
    const parts = { version: 1, size: 2048, cell: 16, pieces: [{ id: 1, shape: 'hood' }] };
    const record = makeRecord({ bytes, paint, parts });
    await store.put(record);
    const loaded = await store.get('mx52016');
    assert(loaded !== null, 'debía existir el modelo guardado');
    assertEqual(loaded.key, 'mx52016');
    assertEqual(loaded.name, 'model.glb');
    assertEqual(loaded.format, 'glb');
    assert(loaded.bytes instanceof ArrayBuffer, 'bytes debe ser un ArrayBuffer');
    assertDeepEqual(new Uint8Array(loaded.bytes), new Uint8Array(bytes));
    assertDeepEqual(loaded.paint, paint);
    assertDeepEqual(loaded.parts, parts);
    assertEqual(loaded.savedAt, record.savedAt);
    assertDeepEqual(Object.keys(loaded).sort(), ['bytes', 'format', 'key', 'name', 'paint', 'parts', 'savedAt']);
    assertEqual(await store.get('no-existe'), null);

    const obj = objBytes();
    await store.put(makeRecord({
      key: 'toyotagr86', name: 'coche.obj', format: 'obj', bytes: obj, paint: ['body'], parts: null, savedAt: 5,
    }));
    const loadedObj = await store.get('toyotagr86');
    assert(loadedObj !== null, 'debía existir el modelo OBJ');
    assertEqual(loadedObj.format, 'obj');
    assertEqual(loadedObj.parts, null);
    assertDeepEqual(new Uint8Array(loadedObj.bytes), new Uint8Array(obj));
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: put rechaza registros inválidos', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  try {
    const badRecords = [
      makeRecord({ key: '' }),
      makeRecord({ key: 'Mayusculas' }),
      makeRecord({ key: '../ruta' }),
      makeRecord({ key: 'a'.repeat(41) }),
      makeRecord({ key: null }),
      makeRecord({ name: '' }),
      makeRecord({ name: 'n'.repeat(201) }),
      makeRecord({ format: 'fbx' }),
      makeRecord({ bytes: {} }),
      makeRecord({ bytes: new ArrayBuffer(0) }),
      makeRecord({ bytes: { byteLength: MODEL_LIMITS.file + 1 } }),
      makeRecord({ paint: [] }),
      makeRecord({ paint: [''] }),
      makeRecord({ paint: ['a'.repeat(201)] }),
      makeRecord({ paint: Array.from({ length: 65 }, () => 'x') }),
      makeRecord({ parts: [] }),
      makeRecord({ savedAt: NaN }),
      makeRecord({ savedAt: Infinity }),
      makeRecord({ savedAt: 'ayer' }),
    ];
    for (const bad of badRecords) {
      await assertRejects(() => store.put(bad), 'model_store_error');
    }
    assertEqual(await store.get('mx52016'), null);
    await assertRejects(() => store.get('MAL'), 'model_store_error');
    await assertRejects(() => store.remove('MAL'), 'model_store_error');
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: un registro con bytes basura se aparta y se borra', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  let db;
  try {
    db = await rawOpen(dbName);
    const savedAt = 1700000000123;
    const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    await rawPut(db, makeRecord({
      key: 'mx52016', bytes: garbage.buffer.slice(0), savedAt,
    }));
    const error = await assertRejects(() => store.get('mx52016'), 'model_corrupt');
    assertEqual(
      error.message,
      'El modelo 3D guardado de este coche estaba dañado y se ha apartado. Vuelve a importarlo.',
    );
    assertEqual(await rawGet(db, 'mx52016'), undefined);
    const copy = await rawGet(db, `mx52016:corrupto:${savedAt}`);
    assert(copy !== undefined, 'debe existir la copia apartada');
    assertEqual(copy.key, `mx52016:corrupto:${savedAt}`);
    assertDeepEqual(new Uint8Array(copy.bytes), garbage);

    // Si savedAt no era un número, la copia lleva la fecha actual.
    await rawPut(db, makeRecord({
      key: 'roto', bytes: garbage.buffer.slice(0), savedAt: 'ayer',
    }));
    await assertRejects(() => store.get('roto'), 'model_corrupt');
    assertEqual(await rawGet(db, 'roto'), undefined);
    const keys = await rawKeys(db);
    const copies = keys.filter((key) => key.startsWith('roto:corrupto:'));
    assertEqual(copies.length, 1);
    const stamp = Number(copies[0].slice('roto:corrupto:'.length));
    assert(Number.isFinite(stamp) && stamp > 0, 'la copia debe llevar una fecha numérica');
  } finally {
    if (db) db.close();
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: remove borra el modelo', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  try {
    await store.put(makeRecord());
    await store.remove('mx52016');
    assertEqual(await store.get('mx52016'), null);
    await store.remove('no-existe');
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: get devuelve los bytes saneados de un registro con images y KHR_lights_punctual', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  let db;
  try {
    db = await rawOpen(dbName);
    const { json, bin } = glbFixture();
    json.images = [{ uri: 'mapa.png' }];
    json.extensions = { KHR_lights_punctual: { lights: [] } };
    json.nodes = [{ mesh: 0, extensions: { KHR_lights_punctual: { light: 0 } } }];
    json.extensionsUsed = ['KHR_lights_punctual', 'KHR_mesh_quantization'];
    await rawPut(db, makeRecord({ bytes: packFixtureGlb(json, bin), savedAt: 1700000000500 }));

    const loaded = await store.get('mx52016');
    assert(loaded !== null, 'debía existir el modelo guardado');
    assert(loaded.bytes instanceof ArrayBuffer, 'bytes debe ser un ArrayBuffer nuevo');
    const out = readGlbJson(loaded.bytes);
    assert(!('images' in out), 'no debe quedar images');
    assert(!('extensions' in out), 'no debe quedar extensions en la raíz');
    assert(!('extensions' in out.nodes[0]), 'no debe quedar extensions en el nodo');
    assertDeepEqual(out.extensionsUsed, ['KHR_mesh_quantization']);
  } finally {
    if (db) db.close();
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: put valida los bytes del modelo', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  try {
    await assertRejects(
      () => store.put(makeRecord({ bytes: new ArrayBuffer(8) })),
      'model_invalid',
    );
    await assertRejects(
      () => store.put(makeRecord({
        name: 'roto.obj',
        format: 'obj',
        bytes: new TextEncoder().encode('esto no es un obj\n').buffer,
      })),
      'model_invalid',
    );
    assertEqual(await store.get('mx52016'), null);
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('model-store: como mucho 3 copias apartadas por coche', async () => {
  const dbName = uniqueDbName();
  const store = await openModelStore({ dbName });
  let db;
  try {
    db = await rawOpen(dbName);
    const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const savedAt of [1000, 2000, 3000, 4000]) {
      await rawPut(db, makeRecord({ bytes: garbage.buffer.slice(0), savedAt }));
      await assertRejects(() => store.get('mx52016'), 'model_corrupt');
    }
    const keys = await rawKeys(db);
    const copies = keys.filter((key) => key.startsWith('mx52016:corrupto:')).sort();
    assertDeepEqual(copies, [
      'mx52016:corrupto:2000',
      'mx52016:corrupto:3000',
      'mx52016:corrupto:4000',
    ]);
    assertEqual(await rawGet(db, 'mx52016'), undefined);
  } finally {
    if (db) db.close();
    store.close();
    await deleteDb(dbName);
  }
});
