// Pruebas de web/js/io/custom-design.js (diseños propios importados) y
// web/js/io/design-store.js (diseños propios en IndexedDB).

import { test, assert, assertEqual, assertDeepEqual, assertRejects } from './runner.js';
import { readCustomDesign, MAX_DESIGN_BYTES } from '../io/custom-design.js';
import { openDesignStore } from '../io/design-store.js';

// ---------------------------------------------------------------- utilidades de imagen

function makeCanvas(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  paint(ctx, width, height);
  return canvas;
}

function canvasBlob(canvas, mime = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(`No se pudo codificar la imagen de prueba como ${mime}.`));
    }, mime, quality);
  });
}

async function makeFile(canvas, name, mime = 'image/png') {
  const blob = await canvasBlob(canvas, mime, mime === 'image/jpeg' ? 0.95 : undefined);
  return new File([blob], name, { type: mime });
}

async function pngBlob() {
  const canvas = makeCanvas(2, 2, (ctx) => {
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 2, 2);
  });
  return canvasBlob(canvas, 'image/png');
}

// ---------------------------------------------------------------- custom-design

test('custom-design: PNG con rojo, verde y azul puros se clasifica como recolor', async () => {
  const side = 16;
  const canvas = makeCanvas(side, side, (ctx) => {
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, side / 2, side / 2);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(side / 2, 0, side / 2, side / 2);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(0, side / 2, side / 2, side / 2);
    ctx.fillStyle = '#ffff00';
    ctx.fillRect(side / 2, side / 2, side / 2, side / 2);
  });
  const file = await makeFile(canvas, 'primarios.png');
  const result = await readCustomDesign(file, side);
  assertEqual(result.name, 'primarios.png');
  assertEqual(result.kind, 'recolor');
  assertEqual(result.share, 1);
  assert(result.blob instanceof Blob, 'blob debe ser un Blob');
  assertEqual(result.blob.type, 'image/png');
  assert(result.blob.size > 0, 'el PNG no puede estar vacío');
  const bitmap = await createImageBitmap(result.blob);
  assertEqual(bitmap.width, side);
  assertEqual(bitmap.height, side);
  bitmap.close();
});

test('custom-design: fondo y líneas grises de la plantilla no impiden recolor', async () => {
  const side = 64;
  const canvas = makeCanvas(side, side, (ctx) => {
    ctx.fillStyle = '#d9d9d9';
    ctx.fillRect(0, 0, side, side);
    ctx.strokeStyle = '#555555';
    ctx.lineWidth = 2;
    for (const p of [0, 16, 32, 48]) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, side);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(side, p);
      ctx.stroke();
    }
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(4, 4, 24, 24);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(36, 4, 24, 24);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(4, 36, 24, 24);
    const rg = ctx.createLinearGradient(28, 0, 36, 0);
    rg.addColorStop(0, '#ff0000');
    rg.addColorStop(1, '#00ff00');
    ctx.fillStyle = rg;
    ctx.fillRect(28, 4, 8, 24);
    const rb = ctx.createLinearGradient(0, 28, 0, 36);
    rb.addColorStop(0, '#ff0000');
    rb.addColorStop(1, '#0000ff');
    ctx.fillStyle = rb;
    ctx.fillRect(4, 28, 24, 8);
    const gb = ctx.createLinearGradient(0, 28, 0, 36);
    gb.addColorStop(0, '#00ff00');
    gb.addColorStop(1, '#0000ff');
    ctx.fillStyle = gb;
    ctx.fillRect(36, 28, 24, 8);
  });
  const file = await makeFile(canvas, 'plantilla.png');
  const result = await readCustomDesign(file, side);
  assertEqual(result.name, 'plantilla.png');
  assertEqual(result.kind, 'recolor');
  assert(result.share > 0.1, 'debe contar con peso de color suficiente');
  assertEqual(result.blob.type, 'image/png');
});

test('custom-design: un degradado de colores se clasifica como fixed', async () => {
  const side = 64;
  const canvas = makeCanvas(side, side, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, side, 0);
    gradient.addColorStop(0, '#ff0000');
    gradient.addColorStop(1, '#ffffff');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, side, side);
  });
  const file = await makeFile(canvas, 'degradado.png');
  const result = await readCustomDesign(file, side);
  assertEqual(result.name, 'degradado.png');
  assertEqual(result.kind, 'fixed');
  assert(typeof result.share === 'number' && result.share >= 0 && result.share <= 1, 'share fuera de rango');
  assertEqual(result.blob.type, 'image/png');
});

test('custom-design: rechaza una imagen no cuadrada con un mensaje claro', async () => {
  const canvas = makeCanvas(32, 16, (ctx) => {
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 32, 16);
  });
  const file = await makeFile(canvas, 'apaisado.png');
  const error = await assertRejects(() => readCustomDesign(file, 16), 'design_not_square');
  assertEqual(error.message, 'El diseño tiene que ser cuadrado, como la plantilla (por ejemplo 2048 × 2048).');
});

test('custom-design: bytes basura y fichero demasiado grande se rechazan', async () => {
  const garbage = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'basura.png', { type: 'image/png' });
  await assertRejects(() => readCustomDesign(garbage, 16), 'image_type');
  const huge = {
    name: 'enorme.png',
    size: MAX_DESIGN_BYTES + 1,
    arrayBuffer: () => { throw new Error('no se debe leer un fichero demasiado grande'); },
  };
  await assertRejects(() => readCustomDesign(huge, 16), 'file_too_large');
});

test('custom-design: acepta un JPEG cuadrado y lo devuelve como PNG del tamaño pedido', async () => {
  const canvas = makeCanvas(16, 16, (ctx) => {
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 16, 16);
  });
  const file = await makeFile(canvas, 'foto.jpg', 'image/jpeg');
  const result = await readCustomDesign(file, 24);
  assertEqual(result.name, 'foto.jpg');
  assert(result.kind === 'recolor' || result.kind === 'fixed', 'kind no válido');
  assertEqual(result.blob.type, 'image/png');
  const bitmap = await createImageBitmap(result.blob);
  assertEqual(bitmap.width, 24);
  assertEqual(bitmap.height, 24);
  bitmap.close();
});

// ---------------------------------------------------------------- design-store

let dbCounter = 0;

function uniqueDbName() {
  dbCounter += 1;
  return `test-design-store-${Date.now()}-${dbCounter}`;
}

function makeRecord(blob, overrides = {}) {
  return {
    id: 'mx52016:1',
    car: 'mx52016',
    name: 'diseño.png',
    kind: 'recolor',
    blob,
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
    const tx = db.transaction('designs', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('transacción abortada'));
    tx.onerror = () => reject(tx.error ?? new Error('error de transacción'));
    tx.objectStore('designs').put(record);
  });
}

function rawGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('designs', 'readonly');
    const request = tx.objectStore('designs').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function rawKeys(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('designs', 'readonly').objectStore('designs').getAllKeys();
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

test('design-store: put, list por coche y remove', async () => {
  const dbName = uniqueDbName();
  const store = await openDesignStore({ dbName });
  try {
    const blob = await pngBlob();
    await store.put(makeRecord(blob, { id: 'mx52016:1', name: 'uno.png', kind: 'recolor', savedAt: 10 }));
    await store.put(makeRecord(blob, { id: 'mx52016:2', name: 'dos.png', kind: 'fixed', savedAt: 20 }));
    await store.put(makeRecord(blob, {
      id: 'toyotagr86:1', car: 'toyotagr86', name: 'otro.png', kind: 'fixed', savedAt: 30,
    }));

    const list = await store.list('mx52016');
    assertEqual(list.length, 2);
    assertDeepEqual(Object.keys(list[0]).sort(), ['blob', 'car', 'id', 'kind', 'name', 'savedAt']);
    const byId = new Map(list.map((record) => [record.id, record]));
    assertEqual(byId.get('mx52016:1').name, 'uno.png');
    assertEqual(byId.get('mx52016:1').kind, 'recolor');
    assertEqual(byId.get('mx52016:1').car, 'mx52016');
    assertEqual(byId.get('mx52016:1').savedAt, 10);
    assert(byId.get('mx52016:1').blob instanceof Blob, 'blob debe ser un Blob');
    assertEqual(byId.get('mx52016:1').blob.type, 'image/png');
    assertEqual(byId.get('mx52016:2').kind, 'fixed');
    assert(!byId.has('toyotagr86:1'), 'list no debe mezclar coches');
    assertEqual((await store.list('otro_coche')).length, 0);

    await store.remove('mx52016:1');
    const after = await store.list('mx52016');
    assertEqual(after.length, 1);
    assertEqual(after[0].id, 'mx52016:2');
    await store.remove('mx52016:2');
    assertEqual((await store.list('mx52016')).length, 0);
    await store.remove('mx52016:99');
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('design-store: put rechaza registros inválidos', async () => {
  const dbName = uniqueDbName();
  const store = await openDesignStore({ dbName });
  try {
    const blob = await pngBlob();
    const badRecords = [
      makeRecord(blob, { id: '' }),
      makeRecord(blob, { id: 'mx52016' }),
      makeRecord(blob, { id: 'mx52016:abc' }),
      makeRecord(blob, { id: 'toyotagr86:1' }),
      makeRecord(blob, { id: 'MAL:1' }),
      makeRecord(blob, { id: 'mx52016:1:corrupto:5' }),
      makeRecord(blob, { id: null }),
      makeRecord(blob, { car: '' }),
      makeRecord(blob, { car: 'Mayusculas' }),
      makeRecord(blob, { car: '../ruta' }),
      makeRecord(blob, { car: 'a'.repeat(41) }),
      makeRecord(blob, { name: '' }),
      makeRecord(blob, { name: 'n'.repeat(81) }),
      makeRecord(blob, { name: 7 }),
      makeRecord(blob, { kind: 'otro' }),
      makeRecord(blob, { kind: null }),
      makeRecord(blob, { blob: null }),
      makeRecord(blob, { blob: { type: 'image/png', size: 10 } }),
      makeRecord(blob, { blob: new Blob(['x'], { type: 'image/jpeg' }) }),
      makeRecord(blob, { blob: new Blob([], { type: 'image/png' }) }),
      makeRecord(blob, { savedAt: NaN }),
      makeRecord(blob, { savedAt: Infinity }),
      makeRecord(blob, { savedAt: 'ayer' }),
    ];
    for (const bad of badRecords) {
      await assertRejects(() => store.put(bad), 'design_store_error');
    }
    assertEqual((await store.list('mx52016')).length, 0);
    await assertRejects(() => store.list('MAL'), 'design_store_error');
    await assertRejects(() => store.list(null), 'design_store_error');
    await assertRejects(() => store.remove('MAL'), 'design_store_error');
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('design-store: como mucho 20 diseños por coche', async () => {
  const dbName = uniqueDbName();
  const store = await openDesignStore({ dbName });
  try {
    const blob = await pngBlob();
    for (let i = 1; i <= 20; i++) {
      await store.put(makeRecord(blob, { id: `mx52016:${i}`, savedAt: i }));
    }
    assertEqual((await store.list('mx52016')).length, 20);
    const error = await assertRejects(
      () => store.put(makeRecord(blob, { id: 'mx52016:21', savedAt: 21 })),
      'design_limit',
    );
    assert(error.message.includes('20'), 'el mensaje debe indicar el tope de 20');

    // Sobrescribir un diseño existente no cuenta como uno nuevo.
    await store.put(makeRecord(blob, { id: 'mx52016:1', name: 'cambiado.png', savedAt: 100 }));
    // Cada coche tiene su propio tope.
    await store.put(makeRecord(blob, {
      id: 'toyotagr86:1', car: 'toyotagr86', savedAt: 1,
    }));
    // Al borrar uno, cabe otro.
    await store.remove('mx52016:2');
    await store.put(makeRecord(blob, { id: 'mx52016:21', savedAt: 21 }));

    const list = await store.list('mx52016');
    assertEqual(list.length, 20);
    const ids = new Set(list.map((record) => record.id));
    assert(ids.has('mx52016:21'), 'debe estar el diseño nuevo');
    assert(!ids.has('mx52016:2'), 'no debe estar el diseño borrado');
    const changed = list.find((record) => record.id === 'mx52016:1');
    assertEqual(changed.name, 'cambiado.png');
  } finally {
    store.close();
    await deleteDb(dbName);
  }
});

test('design-store: un registro dañado se aparta a cuarentena y se borra', async () => {
  const dbName = uniqueDbName();
  const store = await openDesignStore({ dbName });
  let db;
  try {
    db = await rawOpen(dbName);
    const blob = await pngBlob();
    await rawPut(db, makeRecord(blob, { id: 'mx52016:1', savedAt: 5 }));
    const savedAt = 1700000000123;
    await rawPut(db, makeRecord(blob, { id: 'mx52016:9', kind: 'inventado', savedAt }));

    const error = await assertRejects(() => store.list('mx52016'), 'design_corrupt');
    assert(error.message.length > 0, 'el error debe explicar el problema');
    assertEqual(await rawGet(db, 'mx52016:9'), undefined);
    const copy = await rawGet(db, `mx52016:9:corrupto:${savedAt}`);
    assert(copy !== undefined, 'debe existir la copia apartada');
    assertEqual(copy.id, `mx52016:9:corrupto:${savedAt}`);
    assertEqual(copy.kind, 'inventado');

    const list = await store.list('mx52016');
    assertEqual(list.length, 1);
    assertEqual(list[0].id, 'mx52016:1');

    // Si savedAt no era un número, la copia lleva la fecha actual.
    await rawPut(db, makeRecord(blob, {
      id: 'mx52016:8', name: 'n'.repeat(81), savedAt: 'ayer',
    }));
    await assertRejects(() => store.list('mx52016'), 'design_corrupt');
    assertEqual(await rawGet(db, 'mx52016:8'), undefined);
    const keys = await rawKeys(db);
    const copies = keys.filter((key) => typeof key === 'string' && key.startsWith('mx52016:8:corrupto:'));
    assertEqual(copies.length, 1);
    const stamp = Number(copies[0].slice('mx52016:8:corrupto:'.length));
    assert(Number.isFinite(stamp) && stamp > 0, 'la copia debe llevar una fecha numérica');
  } finally {
    if (db) db.close();
    store.close();
    await deleteDb(dbName);
  }
});
