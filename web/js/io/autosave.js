// Autoguardado en IndexedDB. Único módulo de io/ con almacenamiento.
// Base de datos `dbName` con un almacén de objetos `projects` y keyPath 'key'.
// Cada registro: { key, car, savedAt, bytes, project, assets: [[id, Uint8Array], ...] }.
// Un registro que no se puede leer no se borra: se copia a `<key>:corrupto:<savedAt>`, una clave que la
// API pública no admite (no sale en list() ni se puede sobrescribir). Se guardan como mucho MAX_COPIES
// por clave y se pueden descargar con exportCopy().

import { IoError } from './errors.js';
import { validateProject, checkPngHeader, packProject } from './project.js';
import { encodeZip } from './zip.js';

const DB_VERSION = 1;
const STORE_NAME = 'projects';
const KEY_RE = /^[a-z0-9_-]{1,64}$/;
const MAX_ASSET_PIXELS = 64 * 1024 * 1024;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const TEXT_ENCODER = new TextEncoder();
const MAX_COPIES = 3;
const COPY_KEY_RE = /^[a-z0-9_-]{1,64}:corrupto:[0-9.e+-]{1,32}$/;
const ASSET_ID_RE = /^[a-z0-9_-]{1,32}$/;

function validateKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new IoError('autosave_key', 'La clave de autoguardado debe cumplir ^[a-z0-9_-]{1,64}$.');
  }
  return key;
}

function validateLimit(maxBytes) {
  if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new IoError('autosave_limit', 'El límite de tamaño del autoguardado no es válido.');
  }
  return maxBytes;
}

function unavailable(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('autosave_unavailable', text);
}

function storageError(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('autosave_error', text);
}

function corrupt(message) {
  return new IoError('autosave_corrupt', `Registro de autoguardado no válido: ${message}`);
}

function openDatabase(dbName) {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      reject(unavailable('El autoguardado no está disponible: el navegador no ofrece IndexedDB.'));
      return;
    }
    let request;
    try {
      request = idb.open(dbName, DB_VERSION);
    } catch (error) {
      reject(unavailable('No se pudo abrir el almacenamiento de autoguardado.', error));
      return;
    }
    let settled = false;
    const fail = (message, cause) => {
      if (settled) return;
      settled = true;
      reject(unavailable(message, cause));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onblocked = () => fail('El almacenamiento de autoguardado está bloqueado por otra pestaña.');
    request.onerror = () => fail('No se pudo abrir el almacenamiento de autoguardado.', request.error);
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
  });
}

function withStore(db, mode, body) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (error) {
      reject(storageError('No se pudo acceder al autoguardado.', error));
      return;
    }
    let result;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(storageError('No se pudo acceder al autoguardado.', error));
    };
    tx.oncomplete = () => finish(result);
    tx.onabort = () => fail(tx.error);
    tx.onerror = () => { /* el fallo llega también por onabort */ };
    try {
      body(tx.objectStore(STORE_NAME), (value) => { result = value; });
    } catch (error) {
      fail(error);
      try {
        tx.abort();
      } catch (_e) {
        // la transacción ya estaba terminada
      }
    }
  });
}

function getRecord(db, key) {
  return withStore(db, 'readonly', (store, setResult) => {
    const request = store.get(key);
    request.onsuccess = () => setResult(request.result);
  });
}

/**
 * Copia el registro de `key`, tal cual, a su clave de apartados y purga los sobrantes: quedan la copia
 * recién hecha y las más recientes hasta MAX_COPIES. Devuelve la clave de la copia, o null si no había
 * registro.
 */
function copyAside(db, key) {
  return withStore(db, 'readwrite', (store, setResult) => {
    setResult(null);
    const request = store.get(key);
    request.onsuccess = () => {
      const record = request.result;
      if (record === undefined) return;
      const stamp = Number.isFinite(record.savedAt) ? record.savedAt : 0;
      const prefix = `${key}:corrupto:`;
      const copyKey = `${prefix}${stamp}`;
      store.put({ ...record, key: copyKey });
      setResult(copyKey);
      const listing = store.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      listing.onsuccess = () => {
        const age = (other) => Number(other.slice(prefix.length)) || 0;
        const older = listing.result.filter((other) => other !== copyKey).sort((a, b) => age(b) - age(a));
        for (const other of older.slice(MAX_COPIES - 1)) store.delete(other);
      };
    };
  });
}

/**
 * Aparta el registro de `key` y devuelve la clave de la copia (o null). Mientras no se consiga, la clave
 * queda en `unpreserved` y saveRecord se niega a sobrescribirla.
 */
async function quarantineRecord(db, key, unpreserved) {
  validateKey(key);
  unpreserved.add(key);
  const copyKey = await copyAside(db, key);
  unpreserved.delete(key);
  return copyKey;
}

/**
 * ZIP sin validar con lo que haya en el registro: project.json y las imágenes. Los nombres de entrada
 * salen de un patrón fijo, nunca del registro tal cual.
 */
async function packRaw(record) {
  const json = JSON.stringify(record.project ?? null, null, 2);
  const entries = [{ name: 'project.json', data: TEXT_ENCODER.encode(json) }];
  const names = new Set();
  const pairs = Array.isArray(record.assets) ? record.assets : [];
  pairs.forEach((pair, index) => {
    if (!Array.isArray(pair) || !(pair[1] instanceof Uint8Array)) return;
    const [id, data] = pair;
    let name = typeof id === 'string' && ASSET_ID_RE.test(id) ? `assets/${id}.png` : null;
    if (name === null || names.has(name)) name = `assets/recurso.${index}.png`;
    names.add(name);
    entries.push({ name, data });
  });
  return encodeZip(entries);
}

/**
 * El registro apartado como fichero descargable: un .skinproj si se puede empaquetar y, si no, un .zip
 * con el project.json y las imágenes tal como estaban.
 * @returns {Promise<{name: string, bytes: Uint8Array}>}
 */
async function exportCopy(db, copyKey) {
  if (typeof copyKey !== 'string' || !COPY_KEY_RE.test(copyKey)) {
    throw new IoError('autosave_key', 'La clave de la copia apartada no es válida.');
  }
  const record = await getRecord(db, copyKey);
  if (record === undefined) throw new IoError('autosave_missing', 'La copia apartada ya no existe.');
  const car = copyKey.slice(0, copyKey.indexOf(':'));
  const date = new Date(record.savedAt);
  const stamp = Number.isNaN(date.getTime()) ? 'sin-fecha' : date.toISOString().slice(0, 19).replace(/[-:]/g, '');
  const base = `autoguardado-${car}-${stamp}`;
  try {
    const assets = new Map(record.assets);
    return { name: `${base}.skinproj`, bytes: await packProject(record.project, assets) };
  } catch (_invalid) {
    try {
      return { name: `${base}.zip`, bytes: await packRaw(record) };
    } catch (error) {
      throw storageError('No se pudo empaquetar la copia apartada.', error);
    }
  }
}

/** Valida los recursos de un proyecto antes de guardar. */
function prepareAssets(project, assets) {
  if (!(assets instanceof Map)) {
    throw new IoError('project_asset', 'Los recursos del proyecto deben ser un Map.');
  }
  for (const id of assets.keys()) {
    if (!Object.prototype.hasOwnProperty.call(project.assets, id)) {
      throw new IoError('project_asset', `El recurso «${id}» no está declarado en el proyecto.`);
    }
  }
  const declared = Object.keys(project.assets);
  const entries = [];
  let assetBytes = 0;
  let pixels = 0;
  for (const id of declared) {
    const bytes = assets.get(id);
    if (bytes === undefined) {
      throw new IoError('project_missing', `Falta el recurso «${id}» del proyecto.`);
    }
    if (!(bytes instanceof Uint8Array)) {
      throw new IoError('project_asset', `El recurso «${id}» no es un PNG válido.`);
    }
    const { width, height } = checkPngHeader(bytes, id);
    pixels += width * height;
    if (pixels > MAX_ASSET_PIXELS) {
      throw new IoError('project_asset', 'Las imágenes del proyecto suman más de 64 megapíxeles.');
    }
    assetBytes += bytes.length;
    entries.push([id, bytes]);
  }
  return { entries, assetBytes };
}

function projectByteLength(project) {
  return TEXT_ENCODER.encode(JSON.stringify(project)).length;
}

/** Vuelve a validar un registro leído de IndexedDB. Lanza IoError si algo está mal. */
function validateRecord(record, key, maxBytes) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw corrupt('no es un objeto.');
  }
  if (record.key !== key) throw corrupt('la clave no coincide.');
  if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt) || record.savedAt <= 0) {
    throw corrupt('savedAt no es válido.');
  }
  if (!Number.isInteger(record.bytes) || record.bytes < 0) {
    throw corrupt('bytes no es válido.');
  }
  const project = validateProject(record.project);
  if (record.car !== project.car) throw corrupt('el coche no coincide con el proyecto.');
  if (!Array.isArray(record.assets)) throw corrupt('assets no es una lista.');
  const declared = Object.keys(project.assets);
  if (record.assets.length !== declared.length) {
    throw corrupt('faltan o sobran recursos.');
  }
  const declaredSet = new Set(declared);
  const assets = new Map();
  let assetBytes = 0;
  let pixels = 0;
  for (const pair of record.assets) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') {
      throw corrupt('un recurso no tiene forma [id, bytes].');
    }
    const id = pair[0];
    const bytes = pair[1];
    if (!declaredSet.has(id) || assets.has(id)) throw corrupt(`recurso «${id}» inesperado o repetido.`);
    if (!(bytes instanceof Uint8Array)) throw corrupt(`el recurso «${id}» no es un Uint8Array.`);
    const { width, height } = checkPngHeader(bytes, id);
    pixels += width * height;
    if (pixels > MAX_ASSET_PIXELS) {
      throw new IoError('project_asset', 'Las imágenes del proyecto suman más de 64 megapíxeles.');
    }
    assetBytes += bytes.length;
    assets.set(id, bytes);
  }
  if (assets.size !== declared.length) throw corrupt('faltan recursos declarados.');
  const total = projectByteLength(project) + assetBytes;
  if (total !== record.bytes) throw corrupt('el tamaño guardado no coincide.');
  if (total > maxBytes) {
    throw new IoError('autosave_too_big', `El proyecto ocupa ${total} bytes y el máximo de autoguardado es ${maxBytes}.`);
  }
  return { project, assets, savedAt: record.savedAt };
}

function metadataOf(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return null;
  if (typeof record.key !== 'string' || !KEY_RE.test(record.key)) return null;
  if (typeof record.car !== 'string') return null;
  if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt) || record.savedAt <= 0) return null;
  if (typeof record.bytes !== 'number' || !Number.isFinite(record.bytes) || record.bytes < 0) return null;
  return { key: record.key, car: record.car, savedAt: record.savedAt, bytes: record.bytes };
}

async function saveRecord(db, key, input, maxBytes, unpreserved) {
  validateKey(key);
  if (unpreserved.has(key)) await quarantineRecord(db, key, unpreserved);
  const source = input ?? {};
  const project = validateProject(source.project);
  const { entries, assetBytes } = prepareAssets(project, source.assets);
  const total = projectByteLength(project) + assetBytes;
  if (total > maxBytes) {
    throw new IoError('autosave_too_big', `El proyecto ocupa ${total} bytes y el máximo de autoguardado es ${maxBytes}.`);
  }
  const record = {
    key,
    car: project.car,
    savedAt: Date.now(),
    bytes: total,
    project,
    assets: entries,
  };
  await withStore(db, 'readwrite', (store) => {
    store.put(record);
  });
  return { key, car: record.car, savedAt: record.savedAt, bytes: record.bytes };
}

async function loadRecord(db, key, maxBytes, unpreserved) {
  validateKey(key);
  let record;
  try {
    record = await getRecord(db, key);
  } catch (error) {
    unpreserved.add(key); // puede que haya algo: se copiará antes de escribir encima
    throw error;
  }
  if (record === undefined) return null;
  try {
    return validateRecord(record, key, maxBytes);
  } catch (error) {
    let outcome = 'Se conserva una copia aparte.';
    let copyKey = null;
    try {
      copyKey = await quarantineRecord(db, key, unpreserved);
    } catch (_copyError) {
      outcome = 'No se ha podido copiar aparte y no se sobrescribirá.';
    }
    const failure = new IoError('autosave_corrupt', `${error.message} ${outcome}`);
    failure.copyKey = copyKey;
    throw failure;
  }
}

async function listRecords(db) {
  const items = [];
  await withStore(db, 'readonly', (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const meta = metadataOf(cursor.value);
      if (meta !== null) items.push(meta);
      cursor.continue();
    };
  });
  return items;
}

async function removeRecord(db, key) {
  validateKey(key);
  await withStore(db, 'readwrite', (store) => {
    store.delete(key);
  });
}

/**
 * Abre el almacén de autoguardado.
 * @param {{ dbName?: string, maxBytes?: number }} [options]
 */
export async function openAutosave({ dbName = 'skinsiracing', maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (typeof dbName !== 'string' || dbName.length === 0) {
    throw new IoError('autosave_db', 'El nombre de la base de datos de autoguardado no es válido.');
  }
  const limit = validateLimit(maxBytes);
  const db = await openDatabase(dbName);
  const unpreserved = new Set(); // claves cuyo registro hay que copiar antes de sobrescribirlo
  return {
    save: (key, input) => saveRecord(db, key, input, limit, unpreserved),
    load: (key) => loadRecord(db, key, limit, unpreserved),
    quarantine: (key) => quarantineRecord(db, key, unpreserved),
    exportCopy: (copyKey) => exportCopy(db, copyKey),
    list: () => listRecords(db),
    remove: (key) => removeRecord(db, key),
  };
}
