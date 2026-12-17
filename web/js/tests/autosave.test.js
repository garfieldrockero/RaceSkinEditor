// Pruebas de web/js/io/autosave.js: autoguardado en IndexedDB.

import { test, assert, assertEqual, assertDeepEqual, assertRejects } from './runner.js';
import { openAutosave } from '../io/autosave.js';
import { unpackProject } from '../io/project.js';
import { readZip } from '../io/zip.js';
import { createDocCodec, recoverDocument } from '../editor/document-io.js';

// ---------------------------------------------------------------- utilidades

let dbCounter = 0;

function uniqueDbName() {
  dbCounter += 1;
  return `test-autosave-${Date.now()}-${dbCounter}`;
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

/** Conexión directa a IndexedDB para escribir registros a mano en las pruebas. */
function rawOpen(dbName) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function rawPut(db, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('transacción abortada'));
    tx.onerror = () => reject(tx.error ?? new Error('error de transacción'));
    tx.objectStore('projects').put(record);
  });
}

function rawGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readonly');
    const request = tx.objectStore('projects').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// ---------------------------------------------------------------- pruebas

test('autosave: guardar y cargar devuelve lo mismo', async () => {
  const store = await openAutosave({ dbName: uniqueDbName() });
  const project = makeProject();
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  await store.save('mx52016', { project, assets });
  const loaded = await store.load('mx52016');
  assert(loaded !== null, 'debía existir el registro guardado');
  assertDeepEqual(loaded.project, project);
  assertEqual(loaded.assets.size, 1);
  assertDeepEqual(loaded.assets.get('a1'), pngBytes(8, 8));
  assert(typeof loaded.savedAt === 'number' && loaded.savedAt > 0, 'savedAt debe ser una fecha válida');
  assertEqual(await store.load('no-existe'), null);
});

test('autosave: list y remove', async () => {
  const store = await openAutosave({ dbName: uniqueDbName() });
  const project = makeProject();
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  await store.save('uno', { project, assets });
  await store.save('dos', { project: { ...project, car: 'toyotagr86' }, assets });
  const items = await store.list();
  assertEqual(items.length, 2);
  const byKey = new Map(items.map((item) => [item.key, item]));
  assertEqual(byKey.get('uno').car, 'mx52016');
  assertEqual(byKey.get('dos').car, 'toyotagr86');
  for (const item of items) {
    assertDeepEqual(Object.keys(item).sort(), ['bytes', 'car', 'key', 'savedAt']);
    assert(typeof item.savedAt === 'number' && item.savedAt > 0, 'savedAt');
    assert(typeof item.bytes === 'number' && item.bytes > 0, 'bytes');
  }
  await store.remove('uno');
  assertEqual(await store.load('uno'), null);
  assertEqual((await store.list()).length, 1);
  await store.remove('no-existe');
});

test('autosave: una clave inválida da error', async () => {
  const store = await openAutosave({ dbName: uniqueDbName() });
  const project = makeProject();
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  for (const key of ['', 'Mayusculas', 'con espacio', '../ruta', 'a'.repeat(65), 'a/b', null, 42]) {
    await assertRejects(() => store.save(key, { project, assets }), 'autosave_key');
  }
  await assertRejects(() => store.load('MAL'), 'autosave_key');
  await assertRejects(() => store.remove('MAL'), 'autosave_key');
  assertEqual((await store.list()).length, 0);
});

test('autosave: un proyecto inválido no se guarda', async () => {
  const store = await openAutosave({ dbName: uniqueDbName() });
  const bad = makeProject();
  bad.size = 10;
  await assertRejects(
    () => store.save('mx52016', { project: bad, assets: new Map([['a1', pngBytes(8, 8)]]) }),
    'project_invalid',
  );
  await assertRejects(
    () => store.save('mx52016', { project: makeProject(), assets: new Map([['a1', Uint8Array.from([1, 2, 3])]]) }),
    'project_asset',
  );
  assertEqual(await store.load('mx52016'), null);
  assertEqual((await store.list()).length, 0);
});

test('autosave: pasarse de maxBytes da autosave_too_big', async () => {
  const small = await openAutosave({ dbName: uniqueDbName(), maxBytes: 100 });
  const project = makeProject();
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  await assertRejects(() => small.save('mx52016', { project, assets }), 'autosave_too_big');
  assertEqual(await small.load('mx52016'), null);
  assertEqual((await small.list()).length, 0);
  const roomy = await openAutosave({ dbName: uniqueDbName(), maxBytes: 4096 });
  await roomy.save('mx52016', { project, assets });
  assert((await roomy.load('mx52016')) !== null, 'con margen suficiente debe guardar');
});

test('autosave: un registro corrupto avisa al cargar y se conserva aparte', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  const db = await rawOpen(dbName);
  const base = {
    car: 'mx52016',
    savedAt: Date.now(),
    bytes: 10,
    assets: [['a1', pngBytes(8, 8)]],
  };
  const badProject = makeProject();
  badProject.size = 10;
  await rawPut(db, { ...base, key: 'roto1', project: badProject });
  await rawPut(db, {
    ...base,
    key: 'roto2',
    project: makeProject(),
    assets: [['a1', Uint8Array.from([1, 2, 3])]],
  });
  await assertRejects(() => store.load('roto1'), 'autosave_corrupt');
  await assertRejects(() => store.load('roto2'), 'autosave_corrupt');
  for (const key of ['roto1', 'roto2']) {
    assert((await rawGet(db, key)) !== undefined, 'el original no se borra');
    assert((await rawGet(db, `${key}:corrupto:${base.savedAt}`)) !== undefined, 'debe haber una copia aparte');
  }
  assertEqual((await store.list()).some((item) => item.key.includes(':')), false, 'los apartados no se listan');
  // Guardar encima no toca la copia.
  await store.save('roto1', { project: makeProject(), assets: new Map([['a1', pngBytes(8, 8)]]) });
  assert((await store.load('roto1')) !== null);
  assertEqual((await rawGet(db, `roto1:corrupto:${base.savedAt}`)).project.size, 10);
});

test('autosave: un tope menor no hace perder el registro', async () => {
  const dbName = uniqueDbName();
  const roomy = await openAutosave({ dbName });
  await roomy.save('mx52016', { project: makeProject(), assets: new Map([['a1', pngBytes(8, 8)]]) });
  const small = await openAutosave({ dbName, maxBytes: 100 });
  await assertRejects(() => small.load('mx52016'), 'autosave_corrupt');
  assert((await roomy.load('mx52016')) !== null, 'el registro sigue en su sitio');
});

test('autosave: un proyecto de otro tamaño se aparta antes de guardar encima', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  const assets = new Map([['a1', pngBytes(8, 8)]]);
  const { savedAt } = await store.save('mx52016', { project: makeProject(), assets });
  await assertRejects(() => recoverDocument(store, {}, 'mx52016', 1024), 'autosave_corrupt');
  const db = await rawOpen(dbName);
  assert((await rawGet(db, `mx52016:corrupto:${savedAt}`)) !== undefined);
});

test('autosave: una imagen que no se puede decodificar se aparta', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  const assets = new Map([['a1', pngBytes(8, 8)]]); // solo cabecera: no se puede decodificar
  const { savedAt } = await store.save('mx52016', { project: makeProject(), assets });
  await assertRejects(() => recoverDocument(store, createDocCodec(), 'mx52016', 2048), 'autosave_corrupt');
  const db = await rawOpen(dbName);
  assert((await rawGet(db, `mx52016:corrupto:${savedAt}`)) !== undefined);
});

function rawKeys(db) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('projects', 'readonly').objectStore('projects').getAllKeys();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

test('autosave: se guardan las tres copias apartadas más recientes de cada coche', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  const db = await rawOpen(dbName);
  const aside = async (key, savedAt) => {
    await rawPut(db, { key, savedAt });
    return store.quarantine(key);
  };
  await aside('otro', 1);
  // 900 y 1000: el orden es por número, no por texto.
  for (const savedAt of [800, 900, 1000, 1100, 1200]) await aside('mx52016', savedAt);
  const copies = async () => (await rawKeys(db)).filter((key) => key.includes(':')).sort();
  assertDeepEqual(await copies(), [
    'mx52016:corrupto:1000', 'mx52016:corrupto:1100', 'mx52016:corrupto:1200', 'otro:corrupto:1',
  ]);
  // La recién apartada se conserva aunque sea la más antigua.
  assertEqual(await aside('mx52016', 5), 'mx52016:corrupto:5');
  assertDeepEqual(await copies(), [
    'mx52016:corrupto:1100', 'mx52016:corrupto:1200', 'mx52016:corrupto:5', 'otro:corrupto:1',
  ]);
  assertEqual(await store.quarantine('vacio'), null);
});

test('autosave: la copia apartada se descarga como proyecto si se puede empaquetar', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  await store.save('mx52016', { project: makeProject(), assets: new Map([['a1', pngBytes(8, 8)]]) });
  const error = await assertRejects(() => recoverDocument(store, {}, 'mx52016', 1024), 'autosave_corrupt');
  const file = await store.exportCopy(error.copyKey);
  assert(/^autoguardado-mx52016-\d{8}T\d{6}\.skinproj$/.test(file.name), file.name);
  const { project, assets } = await unpackProject(file.bytes);
  assertDeepEqual(project, makeProject());
  assertDeepEqual(assets.get('a1'), pngBytes(8, 8));
});

test('autosave: una copia que no es un proyecto válido se descarga como zip', async () => {
  const dbName = uniqueDbName();
  const store = await openAutosave({ dbName });
  const db = await rawOpen(dbName);
  const project = makeProject();
  project.size = 10;
  const assets = [['a1', pngBytes(8, 8)], ['../fuera', Uint8Array.from([1, 2, 3])], 'basura'];
  await rawPut(db, { key: 'mx52016', car: 'mx52016', savedAt: Date.now(), bytes: 1, project, assets });
  const error = await assertRejects(() => store.load('mx52016'), 'autosave_corrupt');
  const file = await store.exportCopy(error.copyKey);
  assert(file.name.endsWith('.zip'), file.name);
  const files = await readZip(file.bytes);
  assertDeepEqual([...files.keys()].sort(), ['assets/a1.png', 'assets/recurso.1.png', 'project.json']);
  assertEqual(JSON.parse(new TextDecoder().decode(files.get('project.json'))).size, 10);
  await assertRejects(() => store.exportCopy('mx52016'), 'autosave_key');
  await assertRejects(() => store.exportCopy('mx52016:corrupto:1'), 'autosave_missing');
});
