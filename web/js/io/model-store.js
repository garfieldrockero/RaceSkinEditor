// Modelo 3D importado en IndexedDB. Base de datos `dbName` con un almacén `models` y keyPath 'key'.
// Cada registro: { key, name, format, bytes: ArrayBuffer, paint: string[], parts: object|null, savedAt: number }.
// Al leer se valida el registro y los bytes; si algo está mal, se aparta a `<key>:corrupto:<savedAt>` y se borra
// de `key`.

import { IoError } from './errors.js';
import { MODEL_LIMITS, checkModelRecordBytes } from './model-file.js';

const DB_VERSION = 1;
const STORE_NAME = 'models';
const KEY_RE = /^[a-z0-9_-]{1,40}$/;
const MAX_NAME = 200;
const MAX_PAINT = 64;
const UNAVAILABLE_MESSAGE = 'Este navegador no deja guardar el modelo 3D: tendrás que importarlo cada vez.';

function storeError(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('model_store_error', text);
}

function unavailable(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('model_store_unavailable', text);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw storeError('La clave del modelo 3D debe cumplir ^[a-z0-9_-]{1,40}$.');
  }
  return key;
}

/** Valida un registro y devuelve una copia con solo las claves conocidas. */
function validateRecord(record, expectedKey) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw storeError('El registro del modelo 3D no es un objeto.');
  }
  const key = validateKey(record.key);
  if (expectedKey !== undefined && key !== expectedKey) {
    throw storeError('La clave del registro no coincide con la solicitada.');
  }
  if (typeof record.name !== 'string' || record.name.length < 1 || record.name.length > MAX_NAME) {
    throw storeError(`El nombre del modelo 3D debe ser un texto de 1 a ${MAX_NAME} caracteres.`);
  }
  if (record.format !== 'glb' && record.format !== 'obj') {
    throw storeError('El formato del modelo 3D debe ser «glb» u «obj».');
  }
  if (!(record.bytes instanceof ArrayBuffer)) {
    throw storeError('Los bytes del modelo 3D deben ser un ArrayBuffer.');
  }
  if (record.bytes.byteLength < 1 || record.bytes.byteLength > MODEL_LIMITS.file) {
    throw storeError(`El modelo 3D debe ocupar entre 1 byte y ${MODEL_LIMITS.file} bytes.`);
  }
  if (!Array.isArray(record.paint) || record.paint.length < 1 || record.paint.length > MAX_PAINT) {
    throw storeError(`La lista de materiales que se pintan debe tener entre 1 y ${MAX_PAINT} nombres.`);
  }
  for (const material of record.paint) {
    if (typeof material !== 'string' || material.length < 1 || material.length > MAX_NAME) {
      throw storeError(`Cada nombre de material debe ser un texto de 1 a ${MAX_NAME} caracteres.`);
    }
  }
  if (record.parts !== null && !isPlainObject(record.parts)) {
    throw storeError('Las piezas del modelo 3D deben ser un objeto plano o null.');
  }
  if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) {
    throw storeError('La fecha del modelo 3D debe ser un número finito.');
  }
  return {
    key,
    name: record.name,
    format: record.format,
    bytes: record.bytes,
    paint: record.paint.slice(),
    parts: record.parts,
    savedAt: record.savedAt,
  };
}

function openDatabase(dbName) {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      reject(new IoError('model_store_unavailable', UNAVAILABLE_MESSAGE));
      return;
    }
    let request;
    try {
      request = idb.open(dbName, DB_VERSION);
    } catch (error) {
      reject(unavailable(UNAVAILABLE_MESSAGE, error));
      return;
    }
    let settled = false;
    const fail = (cause) => {
      if (settled) return;
      settled = true;
      reject(unavailable(UNAVAILABLE_MESSAGE, cause));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onblocked = () => fail();
    request.onerror = () => fail(request.error);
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
      reject(storeError('No se pudo acceder al almacén de los modelos 3D.', error));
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
      reject(storeError('No se pudo acceder al almacén de los modelos 3D.', error));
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
      } catch (_error) {
        // la transacción ya estaba terminada
      }
    }
  });
}

function readRecord(db, key) {
  return withStore(db, 'readonly', (store, setResult) => {
    const request = store.get(key);
    request.onsuccess = () => setResult(request.result);
  });
}

function stampOf(record) {
  if (record !== null && typeof record === 'object' && typeof record.savedAt === 'number'
      && Number.isFinite(record.savedAt)) {
    return record.savedAt;
  }
  return Date.now();
}

const MAX_CORRUPT_COPIES = 3;

/**
 * Copia el registro a `<key>:corrupto:<savedAt>`, lo borra de `key` y deja como mucho 3 copias
 * apartadas por coche (borra las más viejas).
 */
function quarantineRecord(db, key, record) {
  const copyKey = `${key}:corrupto:${stampOf(record)}`;
  const copy = record !== null && typeof record === 'object' && !Array.isArray(record)
    ? { ...record, key: copyKey }
    : { key: copyKey, value: record };
  const prefix = `${key}:corrupto:`;
  return withStore(db, 'readwrite', (store) => {
    store.put(copy);
    store.delete(key);
    const request = store.getAllKeys();
    request.onsuccess = () => {
      const existing = [];
      for (const candidate of request.result) {
        if (typeof candidate !== 'string' || !candidate.startsWith(prefix) || candidate === copyKey) continue;
        const stamp = Number(candidate.slice(prefix.length));
        existing.push({ key: candidate, stamp: Number.isFinite(stamp) ? stamp : -Infinity });
      }
      existing.sort((a, b) => a.stamp - b.stamp);
      while (existing.length > MAX_CORRUPT_COPIES - 1) {
        const oldest = existing.shift();
        store.delete(oldest.key);
      }
    };
  });
}

async function putRecord(db, input) {
  const record = validateRecord(input);
  checkModelRecordBytes(record.format, new Uint8Array(record.bytes));
  await withStore(db, 'readwrite', (store) => {
    store.put(record);
  });
}

function copyToArrayBuffer(bytes) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

async function getRecord(db, key) {
  validateKey(key);
  const record = await readRecord(db, key);
  if (record === undefined) return null;
  let clean;
  let sanitized;
  try {
    clean = validateRecord(record, key);
    sanitized = checkModelRecordBytes(clean.format, new Uint8Array(clean.bytes));
  } catch (_error) {
    await quarantineRecord(db, key, record);
    throw new IoError(
      'model_corrupt',
      'El modelo 3D guardado de este coche estaba dañado y se ha apartado. Vuelve a importarlo.',
    );
  }
  return { ...clean, bytes: copyToArrayBuffer(sanitized) };
}

async function removeRecord(db, key) {
  validateKey(key);
  await withStore(db, 'readwrite', (store) => {
    store.delete(key);
  });
}

/**
 * Abre el almacén de modelos 3D importados.
 * @param {{ dbName?: string }} [options]
 */
export async function openModelStore({ dbName = 'skins-models' } = {}) {
  if (typeof dbName !== 'string' || dbName.length === 0) {
    throw storeError('El nombre de la base de datos del modelo 3D no es válido.');
  }
  const db = await openDatabase(dbName);
  return {
    get: (key) => getRecord(db, key),
    put: (record) => putRecord(db, record),
    remove: (key) => removeRecord(db, key),
    close: () => db.close(),
  };
}
